//! SSH-клиент: подключение, проверка ключа хоста (TOFU), exec.
//!
//! Порядок безопасного первого подключения:
//! 1. `probe_host_key` соединяется и **отклоняет** ключ, не отправляя логин и пароль.
//!    Пользователь видит отпечаток и решает, доверять ли ему.
//! 2. Отпечаток сохраняется в `known_hosts` приложения.
//! 3. `connect` принимает только сохранённый ключ, при смене соединение рвётся.

use std::collections::HashMap;
use std::str::FromStr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::client;
use russh::keys::{self, Algorithm, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{ChannelMsg, Preferred};
use serde::Serialize;

use crate::error::{AppError, AppResult};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(12);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyInfo {
    pub key_type: String,
    pub fingerprint: String,
}

#[derive(Clone, Debug)]
pub enum Trust {
    /// Только узнать ключ и отклонить его.
    ProbeOnly,
    /// Принять только этот ключ.
    Pinned(HostKeyInfo),
}

pub enum Auth {
    Password(String),
    Key { pem: String, passphrase: Option<String> },
}

pub struct Target {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub auth: Auth,
}

pub struct ClientHandler {
    trust: Trust,
    seen: Arc<Mutex<Option<HostKeyInfo>>>,
}

fn describe(key: &PublicKeyOrCertificate) -> HostKeyInfo {
    match key {
        PublicKeyOrCertificate::PublicKey { key, .. } => HostKeyInfo {
            key_type: key.algorithm().to_string(),
            fingerprint: key.fingerprint(HashAlg::Sha256).to_string(),
        },
        PublicKeyOrCertificate::Certificate(cert) => HostKeyInfo {
            key_type: cert.algorithm().to_string(),
            fingerprint: cert.public_key().fingerprint(HashAlg::Sha256).to_string(),
        },
    }
}

impl client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let info = describe(key);
        let accept = match &self.trust {
            Trust::ProbeOnly => false,
            Trust::Pinned(pin) => pin.fingerprint == info.fingerprint,
        };
        if let Ok(mut seen) = self.seen.lock() {
            *seen = Some(info);
        }
        Ok(accept)
    }

    /// Входящее соединение для обратного проброса: ведём его на адрес, заданный в приложении.
    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: russh::Channel<client::Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let Some((host, port)) = crate::tunnels::reverse_target(connected_port) else {
            reply.reject(russh::ChannelOpenFailure::AdministrativelyProhibited).await;
            return Ok(());
        };
        match tokio::net::TcpStream::connect((host.as_str(), port)).await {
            Ok(mut tcp) => {
                reply.accept().await;
                tokio::spawn(async move {
                    let mut stream = channel.into_stream();
                    let _ = tokio::io::copy_bidirectional(&mut tcp, &mut stream).await;
                });
            }
            Err(_) => reply.reject(russh::ChannelOpenFailure::ConnectFailed).await,
        }
        Ok(())
    }
}

pub type Session = client::Handle<ClientHandler>;

fn config(trust: &Trust) -> Arc<client::Config> {
    let mut preferred = Preferred::default();
    // Если ключ уже сохранён, просим сервер предъявить именно этот тип ключа,
    // иначе при выборе другого алгоритма сработает ложная тревога о смене ключа.
    if let Trust::Pinned(pin) = trust {
        if let Ok(alg) = Algorithm::from_str(&pin.key_type) {
            preferred.key = std::borrow::Cow::Owned(vec![alg]);
        }
    }
    Arc::new(client::Config {
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 3,
        preferred,
        ..Default::default()
    })
}

fn ssh_err(context: &str, e: impl std::fmt::Display) -> AppError {
    AppError::Ssh(format!("{context}: {e}"))
}

async fn open(
    host: &str,
    port: u16,
    trust: Trust,
    via: Option<&Session>,
) -> (AppResult<Session>, Option<HostKeyInfo>) {
    let seen = Arc::new(Mutex::new(None));
    let handler = ClientHandler { trust: trust.clone(), seen: seen.clone() };
    let cfg = config(&trust);
    let res = match via {
        None => {
            let fut = client::connect(cfg, (host.to_string(), port), handler);
            match tokio::time::timeout(CONNECT_TIMEOUT, fut).await {
                Err(_) => Err(timeout_err(host, port)),
                Ok(Err(e)) => Err(ssh_err(&format!("Не удалось подключиться к {host}:{port}"), e)),
                Ok(Ok(s)) => Ok(s),
            }
        }
        Some(jump) => {
            let fut = async {
                let ch = jump
                    .channel_open_direct_tcpip(host.to_string(), port as u32, "127.0.0.1", 0)
                    .await
                    .map_err(|e| ssh_err(&format!("Промежуточный сервер не смог открыть путь к {host}:{port}"), e))?;
                client::connect_stream(cfg, ch.into_stream(), handler)
                    .await
                    .map_err(|e| ssh_err(&format!("Не удалось подключиться к {host}:{port} через промежуточный сервер"), e))
            };
            match tokio::time::timeout(CONNECT_TIMEOUT, fut).await {
                Err(_) => Err(timeout_err(host, port)),
                Ok(r) => r,
            }
        }
    };
    let seen = seen.lock().ok().and_then(|g| g.clone());
    (res, seen)
}

fn timeout_err(host: &str, port: u16) -> AppError {
    AppError::Ssh(format!(
        "Сервер {host}:{port} не отвечает за {} с. Проверьте адрес, порт и сеть.",
        CONNECT_TIMEOUT.as_secs()
    ))
}

/// Узнать ключ хоста, не отправляя учётные данные.
pub async fn probe_host_key(host: &str, port: u16, via: Option<&Session>) -> AppResult<HostKeyInfo> {
    let (res, seen) = open(host, port, Trust::ProbeOnly, via).await;
    match seen {
        Some(info) => Ok(info),
        None => Err(res
            .err()
            .unwrap_or_else(|| AppError::Ssh("Сервер не предъявил ключ хоста".into()))),
    }
}

/// Подключиться и войти. Ключ хоста должен совпасть с сохранённым.
pub async fn connect(target: &Target, pin: HostKeyInfo, via: Option<&Session>) -> AppResult<Session> {
    let (res, seen) = open(&target.host, target.port, Trust::Pinned(pin.clone()), via).await;
    let mut session = match res {
        Ok(s) => s,
        Err(e) => {
            if let Some(seen) = seen {
                if seen.fingerprint != pin.fingerprint {
                    return Err(AppError::Ssh(format!(
                        "Ключ сервера {} изменился! Сохранён {}, сервер предъявил {}. \
                         Это может быть подмена сервера. Соединение не установлено.",
                        target.host, pin.fingerprint, seen.fingerprint
                    )));
                }
            }
            return Err(e);
        }
    };

    let result = match &target.auth {
        Auth::Password(p) => session
            .authenticate_password(&target.user, p)
            .await
            .map_err(|e| ssh_err("Ошибка входа по паролю", e))?,
        Auth::Key { pem, passphrase } => {
            let key = keys::decode_secret_key(pem, passphrase.as_deref()).map_err(|e| {
                ssh_err("Не удалось прочитать приватный ключ (проверьте формат и парольную фразу)", e)
            })?;
            let hash = session
                .best_supported_rsa_hash()
                .await
                .map_err(|e| ssh_err("Ошибка согласования алгоритма", e))?
                .flatten();
            session
                .authenticate_publickey(&target.user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
                .await
                .map_err(|e| ssh_err("Ошибка входа по ключу", e))?
        }
    };
    if !result.success() {
        return Err(AppError::Ssh(
            "Сервер отклонил вход: неверный пользователь, пароль или ключ.".into(),
        ));
    }
    Ok(session)
}

#[derive(Debug, Default)]
pub struct ExecOutput {
    pub stdout: String,
    pub stderr: String,
    pub code: Option<u32>,
}

/// Выполнить команду и собрать вывод. Для коротких команд, не для потоков.
pub async fn exec(session: &Session, command: &str, timeout: Duration) -> AppResult<ExecOutput> {
    let run = async {
        let mut channel = session
            .channel_open_session()
            .await
            .map_err(|e| ssh_err("Не удалось открыть канал", e))?;
        channel
            .exec(true, command)
            .await
            .map_err(|e| ssh_err("Не удалось запустить команду", e))?;
        let mut out = ExecOutput::default();
        let (mut so, mut se) = (Vec::new(), Vec::new());
        while let Some(msg) = channel.wait().await {
            match msg {
                ChannelMsg::Data { data } => so.extend_from_slice(&data),
                ChannelMsg::ExtendedData { data, .. } => se.extend_from_slice(&data),
                ChannelMsg::ExitStatus { exit_status } => out.code = Some(exit_status),
                _ => {}
            }
        }
        out.stdout = String::from_utf8_lossy(&so).into_owned();
        out.stderr = String::from_utf8_lossy(&se).into_owned();
        Ok::<_, AppError>(out)
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| AppError::Ssh(format!("Команда не завершилась за {} с", timeout.as_secs())))?
}

/// Соединения, открытые приложением: одно на сервер, переиспользуется всеми модулями.
#[derive(Default)]
pub struct SshPool {
    conns: tokio::sync::Mutex<HashMap<String, Arc<Session>>>,
}

impl SshPool {
    pub async fn cached(&self, server_id: &str) -> Option<Arc<Session>> {
        let mut conns = self.conns.lock().await;
        match conns.get(server_id) {
            Some(s) if !s.is_closed() => Some(s.clone()),
            Some(_) => {
                conns.remove(server_id);
                None
            }
            None => None,
        }
    }

    pub async fn insert(&self, server_id: &str, session: Session) -> Arc<Session> {
        let s = Arc::new(session);
        self.conns.lock().await.insert(server_id.to_string(), s.clone());
        s
    }

    pub async fn evict(&self, server_id: &str) {
        self.conns.lock().await.remove(server_id);
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use russh::server::{self, Auth as ServerAuth, Msg, Server as _};
    use russh::{Channel, ChannelId};
    use std::net::SocketAddr;

    /// Отпечаток тестового ключа `test-data/host_ed25519` (одноразовый, только для тестов).
    pub(crate) const TEST_FP: &str = "SHA256:7bv5qoQe/u6HcuTS20ppMR3LRjfniZV2HXvH6eWBBz0";

    #[derive(Clone)]
    struct TestServer;

    impl server::Server for TestServer {
        type Handler = TestHandler;
        fn new_client(&mut self, _: Option<SocketAddr>) -> TestHandler {
            TestHandler
        }
    }

    struct TestHandler;

    impl server::Handler for TestHandler {
        type Error = russh::Error;

        async fn auth_password(&mut self, user: &str, password: &str) -> Result<ServerAuth, Self::Error> {
            Ok(if user == "tester" && password == "secret" { ServerAuth::Accept } else { ServerAuth::reject() })
        }

        async fn channel_open_session(
            &mut self,
            _channel: Channel<Msg>,
            reply: server::ChannelOpenHandle,
            _session: &mut server::Session,
        ) -> Result<(), Self::Error> {
            reply.accept().await;
            Ok(())
        }

        /// Обратный проброс: слушаем порт и каждое соединение отдаём клиенту через forwarded-tcpip.
        async fn tcpip_forward(&mut self, address: &str, port: &mut u32, session: &mut server::Session) -> Result<bool, Self::Error> {
            let Ok(l) = tokio::net::TcpListener::bind(("127.0.0.1", *port as u16)).await else { return Ok(false) };
            let (handle, address, p) = (session.handle(), address.to_string(), *port);
            tokio::spawn(async move {
                while let Ok((mut sock, _)) = l.accept().await {
                    let (handle, address) = (handle.clone(), address.clone());
                    tokio::spawn(async move {
                        if let Ok(ch) = handle.channel_open_forwarded_tcpip(address, p, "127.0.0.1", 0).await {
                            let mut st = ch.into_stream();
                            let _ = tokio::io::copy_bidirectional(&mut sock, &mut st).await;
                        }
                    });
                }
            });
            Ok(true)
        }

        /// Проброс порта: соединяемся с адресом и гоним байты в обе стороны.
        async fn channel_open_direct_tcpip(
            &mut self,
            channel: Channel<Msg>,
            host: &str,
            port: u32,
            _oaddr: &str,
            _oport: u32,
            reply: server::ChannelOpenHandle,
            _session: &mut server::Session,
        ) -> Result<(), Self::Error> {
            let addr = format!("{host}:{port}");
            match tokio::net::TcpStream::connect(addr).await {
                Ok(mut tcp) => {
                    reply.accept().await;
                    tokio::spawn(async move {
                        let mut s = channel.into_stream();
                        let _ = tokio::io::copy_bidirectional(&mut s, &mut tcp).await;
                    });
                }
                Err(_) => {
                    let _ = reply;
                }
            }
            Ok(())
        }

        async fn pty_request(
            &mut self,
            channel: ChannelId,
            _term: &str,
            _cols: u32,
            _rows: u32,
            _pw: u32,
            _ph: u32,
            _modes: &[(russh::Pty, u32)],
            session: &mut server::Session,
        ) -> Result<(), Self::Error> {
            session.channel_success(channel)?;
            Ok(())
        }

        async fn shell_request(
            &mut self,
            channel: ChannelId,
            session: &mut server::Session,
        ) -> Result<(), Self::Error> {
            session.channel_success(channel)?;
            session.data(channel, b"ready".to_vec())?;
            Ok(())
        }

        async fn window_change_request(
            &mut self,
            _channel: ChannelId,
            _cols: u32,
            _rows: u32,
            _pw: u32,
            _ph: u32,
            _session: &mut server::Session,
        ) -> Result<(), Self::Error> {
            Ok(())
        }

        /// Ввод возвращается эхом; строка "exit" завершает сессию.
        async fn data(
            &mut self,
            channel: ChannelId,
            data: &[u8],
            session: &mut server::Session,
        ) -> Result<(), Self::Error> {
            if data == b"exit" {
                session.exit_status_request(channel, 0)?;
                session.eof(channel)?;
                session.close(channel)?;
            } else {
                session.data(channel, data.to_vec())?;
            }
            Ok(())
        }

        async fn exec_request(
            &mut self,
            channel: ChannelId,
            data: &[u8],
            session: &mut server::Session,
        ) -> Result<(), Self::Error> {
            session.channel_success(channel)?;
            session.data(channel, format!("echo:{}", String::from_utf8_lossy(data)).into_bytes())?;
            session.exit_status_request(channel, 3)?;
            session.eof(channel)?;
            session.close(channel)?;
            Ok(())
        }
    }

    pub(crate) async fn start_server() -> u16 {
        let key = keys::PrivateKey::from_openssh(include_str!("../test-data/host_ed25519")).unwrap();
        let config = Arc::new(server::Config { keys: vec![key], ..Default::default() });
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let mut s = TestServer;
            let _ = s.run_on_socket(config, &listener).await;
        });
        port
    }

    pub(crate) fn target(port: u16, password: &str) -> Target {
        Target { host: "127.0.0.1".into(), port, user: "tester".into(), auth: Auth::Password(password.into()) }
    }

    pub(crate) fn pin(fp: &str) -> HostKeyInfo {
        HostKeyInfo { key_type: "ssh-ed25519".into(), fingerprint: fp.into() }
    }

    #[tokio::test]
    async fn probe_returns_fingerprint_without_logging_in() {
        let port = start_server().await;
        let info = probe_host_key("127.0.0.1", port, None).await.unwrap();
        assert_eq!(info.fingerprint, TEST_FP);
        assert_eq!(info.key_type, "ssh-ed25519");
    }

    #[tokio::test]
    async fn connect_with_pinned_key_and_exec() {
        let port = start_server().await;
        let session = connect(&target(port, "secret"), pin(TEST_FP), None).await.unwrap();
        let out = exec(&session, "hello", Duration::from_secs(5)).await.unwrap();
        assert_eq!(out.stdout, "echo:hello");
        assert_eq!(out.code, Some(3));
    }

    #[tokio::test]
    async fn changed_host_key_is_refused() {
        let port = start_server().await;
        let err = connect(&target(port, "secret"), pin("SHA256:AAAA"), None).await.err().unwrap();
        assert!(err.to_string().contains("изменился"), "{err}");
    }

    #[tokio::test]
    async fn wrong_password_is_reported() {
        let port = start_server().await;
        let err = connect(&target(port, "nope"), pin(TEST_FP), None).await.err().unwrap();
        assert!(err.to_string().contains("отклонил"), "{err}");
    }

    #[tokio::test]
    async fn unreachable_server_gives_readable_error() {
        let err = probe_host_key("127.0.0.1", 1, None).await.err().unwrap();
        assert!(err.to_string().contains("127.0.0.1"), "{err}");
    }
}

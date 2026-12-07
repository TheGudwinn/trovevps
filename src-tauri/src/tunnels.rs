//! SSH-туннели (проброс порта): локальный порт на этом компьютере ведёт к адресу, доступному с сервера.
//!
//! Слушаем только 127.0.0.1, чтобы туннель не стал открытой дверью для всей сети.
//! Туннели живут, пока работает приложение; список сохраняет интерфейс.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;

use crate::error::{AppError, AppResult};
use crate::ssh::Session;

#[derive(Default)]
struct Stats {
    total: AtomicU64,
    active: AtomicU64,
    last_error: Mutex<String>,
}

/// Обратные пробросы: порт на сервере -> адрес на этом компьютере. Читает обработчик SSH-клиента.
static REVERSE: std::sync::LazyLock<Mutex<HashMap<u32, (String, u16)>>> = std::sync::LazyLock::new(|| Mutex::new(HashMap::new()));

/// Куда вести входящее соединение с порта сервера.
pub fn reverse_target(port: u32) -> Option<(String, u16)> {
    REVERSE.lock().ok()?.get(&port).cloned()
}

struct Running {
    /// порт на сервере, если это обратный туннель
    reverse: Option<u32>,
    task: JoinHandle<()>,
    stats: Arc<Stats>,
    /// Сессия, через которую идёт туннель: если она оборвалась, туннель считается остановленным.
    session: Arc<Session>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TunnelStatus {
    pub id: String,
    pub total: u64,
    pub active: u64,
    pub last_error: String,
}

#[derive(Default)]
pub struct Tunnels {
    map: tokio::sync::Mutex<HashMap<String, Running>>,
}

/// Имя хоста или IP: только буквы, цифры, точка, дефис, двоеточие (IPv6) и подчёркивание.
pub fn valid_host(h: &str) -> bool {
    !h.is_empty() && h.len() <= 253 && h.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '_'))
}

pub fn validate(local_port: u16, remote_host: &str, remote_port: u16) -> AppResult<()> {
    if local_port == 0 || remote_port == 0 {
        return Err(AppError::Invalid("Порт должен быть от 1 до 65535".into()));
    }
    if !valid_host(remote_host) {
        return Err(AppError::Invalid("Адрес назначения: только имя хоста или IP, без пробелов и символов".into()));
    }
    Ok(())
}

/// Куда ведёт туннель: на фиксированный адрес или по запросу клиента (SOCKS5).
#[derive(Clone)]
enum Target {
    Fixed(String, u16),
    Socks,
}

/// Разбирает приветствие и запрос CONNECT SOCKS5 (без пароля). Возвращает адрес назначения.
/// При отказе уже ответила клиенту и вернула причину.
async fn read_socks_request<S: AsyncRead + AsyncWrite + Unpin>(s: &mut S) -> Result<(String, u16), &'static str> {
    let mut head = [0u8; 2];
    s.read_exact(&mut head).await.map_err(|_| "обрыв")?;
    if head[0] != 5 {
        return Err("не SOCKS5");
    }
    let mut methods = vec![0u8; head[1] as usize];
    s.read_exact(&mut methods).await.map_err(|_| "обрыв")?;
    if !methods.contains(&0) {
        let _ = s.write_all(&[5, 0xff]).await;
        return Err("нужен вход без пароля");
    }
    s.write_all(&[5, 0]).await.map_err(|_| "обрыв")?;
    let mut req = [0u8; 4];
    s.read_exact(&mut req).await.map_err(|_| "обрыв")?;
    if req[0] != 5 || req[1] != 1 {
        let _ = s.write_all(&[5, 7, 0, 1, 0, 0, 0, 0, 0, 0]).await;
        return Err("поддержан только CONNECT");
    }
    let host = match req[3] {
        1 => {
            let mut a = [0u8; 4];
            s.read_exact(&mut a).await.map_err(|_| "обрыв")?;
            std::net::Ipv4Addr::from(a).to_string()
        }
        3 => {
            let mut l = [0u8; 1];
            s.read_exact(&mut l).await.map_err(|_| "обрыв")?;
            let mut n = vec![0u8; l[0] as usize];
            s.read_exact(&mut n).await.map_err(|_| "обрыв")?;
            String::from_utf8(n).map_err(|_| "плохое имя")?
        }
        4 => {
            let mut a = [0u8; 16];
            s.read_exact(&mut a).await.map_err(|_| "обрыв")?;
            std::net::Ipv6Addr::from(a).to_string()
        }
        _ => {
            let _ = s.write_all(&[5, 8, 0, 1, 0, 0, 0, 0, 0, 0]).await;
            return Err("тип адреса не поддержан");
        }
    };
    let mut p = [0u8; 2];
    s.read_exact(&mut p).await.map_err(|_| "обрыв")?;
    let port = u16::from_be_bytes(p);
    if port == 0 || !valid_host(&host) {
        let _ = s.write_all(&[5, 1, 0, 1, 0, 0, 0, 0, 0, 0]).await;
        return Err("плохой адрес");
    }
    Ok((host, port))
}

impl Tunnels {
    pub async fn start(
        &self,
        id: &str,
        session: Arc<Session>,
        local_port: u16,
        remote_host: String,
        remote_port: u16,
    ) -> AppResult<()> {
        validate(local_port, &remote_host, remote_port)?;
        self.start_with(id, session, local_port, Target::Fixed(remote_host, remote_port)).await
    }

    /// SOCKS5-прокси на 127.0.0.1: браузер или программа ходят в сеть через сервер.
    pub async fn start_socks(&self, id: &str, session: Arc<Session>, local_port: u16) -> AppResult<()> {
        if local_port == 0 {
            return Err(AppError::Invalid("Порт должен быть от 1 до 65535".into()));
        }
        self.start_with(id, session, local_port, Target::Socks).await
    }

    /// Обратный проброс (как `ssh -R`): порт на сервере (только 127.0.0.1 сервера) ведёт на адрес на этом компьютере.
    pub async fn start_reverse(&self, id: &str, session: Arc<Session>, remote_port: u16, local_host: String, local_port: u16) -> AppResult<()> {
        validate(local_port, &local_host, remote_port)?;
        let mut map = self.map.lock().await;
        if let Some(old) = map.get(id) {
            if !old.task.is_finished() {
                return Err(AppError::Invalid("Этот туннель уже запущен".into()));
            }
            Self::release(old);
            map.remove(id);
        }
        {
            let mut rev = REVERSE.lock().map_err(|_| AppError::Internal("реестр туннелей недоступен".into()))?;
            if rev.contains_key(&(remote_port as u32)) {
                return Err(AppError::Invalid(format!("Порт {remote_port} на сервере уже используется другим обратным туннелем")));
            }
            rev.insert(remote_port as u32, (local_host, local_port));
        }
        let ok = session.tcpip_forward("127.0.0.1", remote_port as u32).await;
        if !matches!(ok, Ok(_)) {
            if let Ok(mut rev) = REVERSE.lock() {
                rev.remove(&(remote_port as u32));
            }
            return Err(AppError::Invalid(format!(
                "Сервер не открыл порт {remote_port}: он занят или запрещён проброс (AllowTcpForwarding в sshd)"
            )));
        }
        let task = tokio::spawn(std::future::pending::<()>());
        map.insert(id.to_string(), Running { reverse: Some(remote_port as u32), task, stats: Arc::new(Stats::default()), session });
        Ok(())
    }

    /// Освобождает порт обратного туннеля в реестре и просит сервер закрыть его.
    fn release(r: &Running) {
        r.task.abort();
        if let Some(p) = r.reverse {
            if let Ok(mut rev) = REVERSE.lock() {
                rev.remove(&p);
            }
            let s = r.session.clone();
            tokio::spawn(async move {
                let _ = s.cancel_tcpip_forward("127.0.0.1", p).await;
            });
        }
    }

    async fn start_with(&self, id: &str, session: Arc<Session>, local_port: u16, target: Target) -> AppResult<()> {
        let mut map = self.map.lock().await;
        if let Some(old) = map.get(id) {
            if !old.task.is_finished() {
                return Err(AppError::Invalid("Этот туннель уже запущен".into()));
            }
            map.remove(id);
        }
        let listener = TcpListener::bind(("127.0.0.1", local_port)).await.map_err(|e| {
            AppError::Invalid(format!("Порт {local_port} на этом компьютере не открыть: {e}. Возможно, он занят."))
        })?;
        let stats = Arc::new(Stats::default());
        let st = stats.clone();
        let keep = session.clone();
        let task = tokio::spawn(async move {
            loop {
                let (mut sock, _) = match listener.accept().await {
                    Ok(x) => x,
                    Err(e) => {
                        set_err(&st, format!("Приём подключений остановлен: {e}"));
                        return;
                    }
                };
                let (session, st, target) = (session.clone(), st.clone(), target.clone());
                tokio::spawn(async move {
                    st.total.fetch_add(1, Ordering::Relaxed);
                    st.active.fetch_add(1, Ordering::Relaxed);
                    let (host, remote_port, socks) = match target {
                        Target::Fixed(h, p) => (h, p, false),
                        Target::Socks => match tokio::time::timeout(std::time::Duration::from_secs(15), read_socks_request(&mut sock)).await {
                            Ok(Ok((h, p))) => (h, p, true),
                            Ok(Err(why)) => {
                                if why != "обрыв" {
                                    set_err(&st, format!("SOCKS: {why}"));
                                }
                                st.active.fetch_sub(1, Ordering::Relaxed);
                                return;
                            }
                            Err(_) => {
                                st.active.fetch_sub(1, Ordering::Relaxed);
                                return;
                            }
                        },
                    };
                    match session.channel_open_direct_tcpip(host.clone(), remote_port as u32, "127.0.0.1", 0).await {
                        Ok(ch) => {
                            if socks && sock.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await.is_err() {
                                st.active.fetch_sub(1, Ordering::Relaxed);
                                return;
                            }
                            let mut stream = ch.into_stream();
                            let _ = tokio::io::copy_bidirectional(&mut sock, &mut stream).await;
                        }
                        Err(e) => {
                            if socks {
                                let _ = sock.write_all(&[5, 5, 0, 1, 0, 0, 0, 0, 0, 0]).await;
                            }
                            set_err(&st, format!("Сервер не открыл путь к {host}:{remote_port}: {e}"))
                        }
                    }
                    st.active.fetch_sub(1, Ordering::Relaxed);
                });
            }
        });
        map.insert(id.to_string(), Running { reverse: None, task, stats, session: keep });
        Ok(())
    }

    pub async fn stop(&self, id: &str) {
        if let Some(r) = self.map.lock().await.remove(id) {
            Self::release(&r);
        }
    }

    pub async fn list(&self) -> Vec<TunnelStatus> {
        let mut map = self.map.lock().await;
        // Оборвался SSH: порт больше не работает, освобождаем его, чтобы туннель можно было поднять заново.
        map.retain(|_, r| {
            if r.session.is_closed() {
                Self::release(r);
                false
            } else {
                true
            }
        });
        map.retain(|_, r| !r.task.is_finished() || !r.stats.last_error.lock().map(|e| e.is_empty()).unwrap_or(true));
        map.iter()
            .filter(|(_, r)| !r.task.is_finished())
            .map(|(id, r)| TunnelStatus {
                id: id.clone(),
                total: r.stats.total.load(Ordering::Relaxed),
                active: r.stats.active.load(Ordering::Relaxed),
                last_error: r.stats.last_error.lock().map(|e| e.clone()).unwrap_or_default(),
            })
            .collect()
    }
}

fn set_err(st: &Stats, msg: String) {
    if let Ok(mut e) = st.last_error.lock() {
        *e = msg;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_input() {
        assert!(validate(5432, "127.0.0.1", 5432).is_ok());
        assert!(validate(8080, "db.internal", 3306).is_ok());
        assert!(validate(0, "x", 1).is_err());
        assert!(validate(1, "x", 0).is_err());
        assert!(validate(80, "a b", 1).is_err());
        assert!(validate(80, "a;rm", 1).is_err());
        assert!(validate(80, "", 1).is_err());
    }

    #[tokio::test]
    async fn forwards_bytes_through_ssh_and_stops() {
        use crate::ssh::tests::{pin, start_server, target, TEST_FP};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        // «база» на стороне сервера: эхо
        let echo = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let echo_port = echo.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = echo.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut buf = [0u8; 64];
                    while let Ok(n) = s.read(&mut buf).await {
                        if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                            break;
                        }
                    }
                });
            }
        });

        let ssh_port = start_server().await;
        let session = Arc::new(crate::ssh::connect(&target(ssh_port, "secret"), pin(TEST_FP), None).await.unwrap());
        let free = {
            let l = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            l.local_addr().unwrap().port()
        };
        let t = Tunnels::default();
        t.start("a", session.clone(), free, "127.0.0.1".into(), echo_port).await.unwrap();
        // повторный запуск того же туннеля отклоняется
        assert!(t.start("a", session, free, "127.0.0.1".into(), echo_port).await.is_err());

        let mut c = tokio::net::TcpStream::connect(("127.0.0.1", free)).await.unwrap();
        c.write_all(b"ping").await.unwrap();
        let mut got = [0u8; 4];
        tokio::time::timeout(std::time::Duration::from_secs(5), c.read_exact(&mut got)).await.unwrap().unwrap();
        assert_eq!(&got, b"ping");
        let st = t.list().await;
        assert_eq!(st.len(), 1);
        assert_eq!(st[0].total, 1);

        t.stop("a").await;
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        assert!(t.list().await.is_empty());
    }

    #[tokio::test]
    async fn socks_request_parsing() {
        async fn run(bytes: &[u8]) -> (Result<(String, u16), &'static str>, Vec<u8>) {
            let (mut a, mut b) = tokio::io::duplex(256);
            b.write_all(bytes).await.unwrap();
            let r = read_socks_request(&mut a).await;
            drop(a);
            let mut reply = vec![];
            b.read_to_end(&mut reply).await.unwrap();
            (r, reply)
        }
        // домен
        let mut m = vec![5, 1, 0, 5, 1, 0, 3, 11];
        m.extend_from_slice(b"example.com");
        m.extend_from_slice(&443u16.to_be_bytes());
        let (r, reply) = run(&m).await;
        assert_eq!(r, Ok(("example.com".into(), 443)));
        assert_eq!(reply, vec![5, 0]);
        // IPv4
        let (r, _) = run(&[5, 1, 0, 5, 1, 0, 1, 10, 0, 0, 7, 0, 80]).await;
        assert_eq!(r, Ok(("10.0.0.7".into(), 80)));
        // не SOCKS5
        assert!(run(&[4, 1, 0]).await.0.is_err());
        // только вход с паролем
        let (r, reply) = run(&[5, 1, 2]).await;
        assert!(r.is_err());
        assert_eq!(reply, vec![5, 0xff]);
        // BIND не поддержан
        let (r, reply) = run(&[5, 1, 0, 5, 2, 0, 1, 1, 1, 1, 1, 0, 80]).await;
        assert!(r.is_err());
        assert_eq!(reply[2], 5);
        assert_eq!(reply[3], 7);
        // странное имя хоста
        let mut m = vec![5, 1, 0, 5, 1, 0, 3, 3];
        m.extend_from_slice(b"a b");
        m.extend_from_slice(&80u16.to_be_bytes());
        assert!(run(&m).await.0.is_err());
    }

    #[tokio::test]
    async fn socks_forwards_through_ssh() {
        use crate::ssh::tests::{pin, start_server, target, TEST_FP};
        let echo = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let echo_port = echo.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = echo.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut buf = [0u8; 64];
                    while let Ok(n) = s.read(&mut buf).await {
                        if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                            break;
                        }
                    }
                });
            }
        });
        let ssh_port = start_server().await;
        let session = Arc::new(crate::ssh::connect(&target(ssh_port, "secret"), pin(TEST_FP), None).await.unwrap());
        let free = {
            let l = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            l.local_addr().unwrap().port()
        };
        let t = Tunnels::default();
        t.start_socks("s", session, free).await.unwrap();
        let mut c = tokio::net::TcpStream::connect(("127.0.0.1", free)).await.unwrap();
        let mut req = vec![5, 1, 0, 5, 1, 0, 1, 127, 0, 0, 1];
        req.extend_from_slice(&echo_port.to_be_bytes());
        c.write_all(&req).await.unwrap();
        let mut rep = [0u8; 12];
        tokio::time::timeout(std::time::Duration::from_secs(5), c.read_exact(&mut rep)).await.unwrap().unwrap();
        assert_eq!(&rep[..2], &[5, 0]);
        assert_eq!(&rep[2..4], &[5, 0]);
        c.write_all(b"hello").await.unwrap();
        let mut got = [0u8; 5];
        tokio::time::timeout(std::time::Duration::from_secs(5), c.read_exact(&mut got)).await.unwrap().unwrap();
        assert_eq!(&got, b"hello");
        t.stop("s").await;
    }

    #[tokio::test]
    async fn reverse_forward_reaches_local_service() {
        use crate::ssh::tests::{pin, start_server, target, TEST_FP};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        // «служба» на этом компьютере: эхо
        let echo = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let echo_port = echo.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = echo.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut buf = [0u8; 64];
                    while let Ok(n) = s.read(&mut buf).await {
                        if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                            break;
                        }
                    }
                });
            }
        });
        let ssh_port = start_server().await;
        let session = Arc::new(crate::ssh::connect(&target(ssh_port, "secret"), pin(TEST_FP), None).await.unwrap());
        let remote = {
            let l = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            l.local_addr().unwrap().port()
        };
        let t = Tunnels::default();
        t.start_reverse("r", session.clone(), remote, "127.0.0.1".into(), echo_port).await.unwrap();
        // тот же порт сервера второй раз не отдаём
        assert!(t.start_reverse("r2", session, remote, "127.0.0.1".into(), echo_port).await.is_err());
        let mut c = tokio::net::TcpStream::connect(("127.0.0.1", remote)).await.unwrap();
        c.write_all(b"back").await.unwrap();
        let mut got = [0u8; 4];
        tokio::time::timeout(std::time::Duration::from_secs(5), c.read_exact(&mut got)).await.unwrap().unwrap();
        assert_eq!(&got, b"back");
        assert_eq!(t.list().await.len(), 1);
        t.stop("r").await;
        assert!(reverse_target(remote as u32).is_none());
    }

    #[tokio::test]
    async fn stop_unknown_is_noop_and_list_empty() {
        let t = Tunnels::default();
        t.stop("nope").await;
        assert!(t.list().await.is_empty());
    }
}

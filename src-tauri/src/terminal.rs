//! Интерактивные терминалы: SSH-канал с PTY, вывод уходит на фронтенд через Tauri Channel.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use russh::client::Msg;
use russh::{ChannelMsg, ChannelWriteHalf};
use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::ssh::Session;

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TermEvent {
    /// Байты вывода в base64.
    Data { data: String },
    Exit { code: Option<u32> },
}

type Writer = Arc<ChannelWriteHalf<Msg>>;

#[derive(Default)]
pub struct Terminals {
    map: Mutex<HashMap<String, Writer>>,
}

impl Terminals {
    fn writer(&self, id: &str) -> AppResult<Writer> {
        self.map
            .lock()
            .map_err(|_| AppError::Internal("Состояние терминалов повреждено".into()))?
            .get(id)
            .cloned()
            .ok_or_else(|| AppError::NotFound("сессия терминала (возможно, она уже закрыта)".into()))
    }

    fn remove(&self, id: &str) {
        if let Ok(mut m) = self.map.lock() {
            m.remove(id);
        }
    }

    pub async fn open(
        self: &Arc<Self>,
        session: &Session,
        cols: u32,
        rows: u32,
        tmux: bool,
        emit: impl Fn(TermEvent) -> bool + Send + 'static,
    ) -> AppResult<String> {
        let channel = session
            .channel_open_session()
            .await
            .map_err(|e| AppError::Ssh(format!("Не удалось открыть канал терминала: {e}")))?;
        channel
            .request_pty(true, "xterm-256color", cols.max(1), rows.max(1), 0, 0, &[])
            .await
            .map_err(|e| AppError::Ssh(format!("Сервер не выдал терминал: {e}")))?;
        if tmux {
            // -A: подключиться к сессии, если она уже есть, иначе создать.
            channel
                .exec(true, "tmux new-session -A -s vpsdesk")
                .await
                .map_err(|e| AppError::Ssh(format!("Не удалось запустить tmux: {e}")))?;
        } else {
            channel
                .request_shell(true)
                .await
                .map_err(|e| AppError::Ssh(format!("Не удалось запустить оболочку: {e}")))?;
        }

        let (mut read, write) = channel.split();
        let id = uuid::Uuid::new_v4().to_string();
        self.map
            .lock()
            .map_err(|_| AppError::Internal("Состояние терминалов повреждено".into()))?
            .insert(id.clone(), Arc::new(write));

        let this = self.clone();
        let sid = id.clone();
        tokio::spawn(async move {
            let mut code = None;
            while let Some(msg) = read.wait().await {
                match msg {
                    ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                        if !emit(TermEvent::Data { data: STANDARD.encode(&data[..]) }) {
                            break; // окно закрыто
                        }
                    }
                    ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
            this.remove(&sid);
            emit(TermEvent::Exit { code });
        });
        Ok(id)
    }

    pub async fn write(&self, id: &str, data: Vec<u8>) -> AppResult<()> {
        self.writer(id)?
            .data_bytes(data)
            .await
            .map_err(|e| AppError::Ssh(format!("Не удалось отправить ввод: {e}")))
    }

    pub async fn resize(&self, id: &str, cols: u32, rows: u32) -> AppResult<()> {
        self.writer(id)?
            .window_change(cols.max(1), rows.max(1), 0, 0)
            .await
            .map_err(|e| AppError::Ssh(format!("Не удалось изменить размер терминала: {e}")))
    }

    pub async fn close(&self, id: &str) -> AppResult<()> {
        let w = self.writer(id);
        self.remove(id);
        if let Ok(w) = w {
            let _ = w.close().await;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ssh::{self, tests::{pin, start_server, target, TEST_FP}};
    use std::time::Duration;
    use tokio::sync::mpsc;

    async fn collect_until(rx: &mut mpsc::UnboundedReceiver<TermEvent>, needle: &str) -> String {
        let mut text = String::new();
        let res = tokio::time::timeout(Duration::from_secs(5), async {
            while let Some(ev) = rx.recv().await {
                if let TermEvent::Data { data } = ev {
                    text.push_str(&String::from_utf8_lossy(&STANDARD.decode(data).unwrap()));
                    if text.contains(needle) {
                        return;
                    }
                }
            }
        })
        .await;
        assert!(res.is_ok(), "не дождались {needle:?}, получено {text:?}");
        text
    }

    #[tokio::test]
    async fn shell_echo_resize_and_exit() {
        let port = start_server().await;
        let session = ssh::connect(&target(port, "secret"), pin(TEST_FP), None).await.unwrap();
        let terms = Arc::new(Terminals::default());
        let (tx, mut rx) = mpsc::unbounded_channel();
        let id = terms.open(&session, 80, 24, false, move |e| tx.send(e).is_ok()).await.unwrap();

        collect_until(&mut rx, "ready").await;
        terms.write(&id, b"hello".to_vec()).await.unwrap();
        collect_until(&mut rx, "hello").await;
        terms.resize(&id, 120, 40).await.unwrap();

        terms.write(&id, b"exit".to_vec()).await.unwrap();
        let exit = tokio::time::timeout(Duration::from_secs(5), async {
            while let Some(ev) = rx.recv().await {
                if let TermEvent::Exit { code } = ev {
                    return code;
                }
            }
            None
        })
        .await
        .expect("сессия не завершилась");
        assert_eq!(exit, Some(0));
        assert!(terms.write(&id, b"x".to_vec()).await.is_err(), "после выхода сессия удалена");
    }
}

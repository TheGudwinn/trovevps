//! Архивы потоком через SSH: папка сервера -> один файл на компьютере и обратно.
//! На сервере ничего не сохраняется: tar и zstd/gzip работают в конвейере.

use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Duration;

use russh::ChannelMsg;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::error::{AppError, AppResult};
use crate::sftp::Flow;
use crate::ssh::{self, Session};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Codec {
    Zstd,
    Gzip,
    None,
}

impl Codec {
    pub fn extension(self) -> &'static str {
        match self {
            Codec::Zstd => ".tar.zst",
            Codec::Gzip => ".tar.gz",
            Codec::None => ".tar",
        }
    }

    /// Определяет сжатие по имени архива.
    pub fn from_file_name(name: &str) -> Option<Codec> {
        let n = name.to_lowercase();
        if n.ends_with(".tar.zst") || n.ends_with(".tzst") {
            Some(Codec::Zstd)
        } else if n.ends_with(".tar.gz") || n.ends_with(".tgz") {
            Some(Codec::Gzip)
        } else if n.ends_with(".tar") {
            Some(Codec::None)
        } else {
            None
        }
    }
}

/// Экранирует строку для POSIX-оболочки.
pub fn quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

pub fn pack_command(parent: &str, name: &str, codec: Codec) -> String {
    let tar = format!("tar -C {} -cf - {}", quote(parent), quote(name));
    match codec {
        Codec::Zstd => format!("{tar} | zstd -T0 -3 -q"),
        Codec::Gzip => format!("{tar} | gzip -c"),
        Codec::None => tar,
    }
}

pub fn unpack_command(dir: &str, codec: Codec) -> String {
    let tar = format!("tar -C {} -xf -", quote(dir));
    let prep = format!("mkdir -p {}", quote(dir));
    match codec {
        Codec::Zstd => format!("{prep} && zstd -dc | {tar}"),
        Codec::Gzip => format!("{prep} && gzip -dc | {tar}"),
        Codec::None => format!("{prep} && {tar}"),
    }
}

/// Лучшее сжатие, доступное на сервере.
pub async fn detect_codec(session: &Session) -> Codec {
    let out = ssh::exec(session, "command -v zstd >/dev/null 2>&1 && echo zstd || echo gzip", Duration::from_secs(15)).await;
    match out {
        Ok(o) if o.stdout.trim() == "zstd" => Codec::Zstd,
        _ => Codec::Gzip,
    }
}

/// Скачивает папку или файл сервера одним архивом. Возвращает путь к созданному файлу.
pub async fn download(session: &Session, remote: &str, local_dir: &Path, codec: Codec, flow: &Flow) -> AppResult<PathBuf> {
    let trimmed = remote.trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(AppError::Invalid("Корень сервера целиком архивировать нельзя. Выберите папку.".into()));
    }
    let name = crate::sftp::base_name(trimmed);
    let parent = crate::sftp::parent(trimmed);
    let stamp = chrono_stamp();
    let target = local_dir.join(format!("{}-{}{}", crate::sftp::sanitize_local(name), stamp, codec.extension()));
    let mut part = target.as_os_str().to_owned();
    part.push(".vpsdesk-part");
    let part = PathBuf::from(part);

    let res = run_download(session, &pack_command(&parent, name, codec), &part, flow).await;
    match res {
        Ok(()) => {
            tokio::fs::rename(&part, &target).await.map_err(|e| AppError::Internal(format!("Не удалось сохранить архив: {e}")))?;
            Ok(target)
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&part).await;
            Err(e)
        }
    }
}

pub(crate) async fn run_download(session: &Session, cmd: &str, part: &Path, flow: &Flow) -> AppResult<()> {
    let mut ch = session.channel_open_session().await.map_err(|e| AppError::Ssh(format!("Не удалось открыть канал: {e}")))?;
    ch.exec(true, cmd).await.map_err(|e| AppError::Ssh(format!("Не удалось запустить tar на сервере: {e}")))?;
    let mut file = tokio::fs::File::create(part).await.map_err(|e| AppError::Internal(format!("Не удалось создать файл: {e}")))?;
    let (mut stderr, mut code) = (Vec::new(), None);
    while let Some(msg) = ch.wait().await {
        if flow.cancel.load(Ordering::Relaxed) {
            let _ = ch.close().await;
            return Err(AppError::Internal("cancelled".into()));
        }
        match msg {
            ChannelMsg::Data { data } => {
                file.write_all(&data).await.map_err(|e| AppError::Internal(format!("Ошибка записи файла: {e}")))?;
                (flow.on_bytes)(data.len() as u64);
            }
            ChannelMsg::ExtendedData { data, .. } => stderr.extend_from_slice(&data),
            ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
            _ => {}
        }
    }
    file.flush().await.map_err(|e| AppError::Internal(format!("Ошибка записи файла: {e}")))?;
    check_exit(code, &stderr)
}

/// Загружает локальный архив и распаковывает его в папку на сервере.
pub async fn upload_extract(session: &Session, local: &Path, remote_dir: &str, flow: &Flow) -> AppResult<()> {
    let fname = local.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let codec = Codec::from_file_name(&fname)
        .ok_or_else(|| AppError::Invalid("Поддерживаются архивы .tar, .tar.gz (.tgz) и .tar.zst.".into()))?;
    let mut ch = session.channel_open_session().await.map_err(|e| AppError::Ssh(format!("Не удалось открыть канал: {e}")))?;
    ch.exec(true, unpack_command(remote_dir, codec)).await.map_err(|e| AppError::Ssh(format!("Не удалось запустить распаковку: {e}")))?;
    let mut src = tokio::fs::File::open(local).await.map_err(|e| AppError::Internal(format!("Не удалось открыть архив: {e}")))?;
    let mut w = ch.make_writer();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        if flow.cancel.load(Ordering::Relaxed) {
            let _ = ch.close().await;
            return Err(AppError::Internal("cancelled".into()));
        }
        let n = src.read(&mut buf).await.map_err(|e| AppError::Internal(format!("Ошибка чтения архива: {e}")))?;
        if n == 0 {
            break;
        }
        if w.write_all(&buf[..n]).await.is_err() {
            break; // удалённая сторона закрылась: причину покажет stderr ниже
        }
        (flow.on_bytes)(n as u64);
    }
    let _ = w.flush().await;
    let _ = ch.eof().await;
    let (mut stderr, mut code) = (Vec::new(), None);
    while let Some(msg) = ch.wait().await {
        match msg {
            ChannelMsg::ExtendedData { data, .. } => stderr.extend_from_slice(&data),
            ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status),
            _ => {}
        }
    }
    check_exit(code, &stderr)
}

fn check_exit(code: Option<u32>, stderr: &[u8]) -> AppResult<()> {
    match code {
        Some(0) => Ok(()),
        // tar завершается с 1, если файл менялся во время чтения: архив при этом пригоден.
        Some(1) if String::from_utf8_lossy(stderr).contains("file changed as we read it") => Ok(()),
        _ => {
            let msg = String::from_utf8_lossy(stderr).trim().to_string();
            let msg = if msg.is_empty() { "команда на сервере завершилась с ошибкой".to_string() } else { msg };
            Err(AppError::Ssh(format!("Сервер сообщил: {}", msg.chars().take(400).collect::<String>())))
        }
    }
}

pub fn timestamp() -> String {
    chrono_stamp()
}

fn chrono_stamp() -> String {
    // Локальное время без внешних зависимостей: секунды от эпохи в UTC, переведённые в дату.
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let days = (secs / 86_400) as i64;
    let (y, m, d) = civil_from_days(days);
    let rem = secs % 86_400;
    format!("{y:04}{m:02}{d:02}-{:02}{:02}{:02}", rem / 3600, rem % 3600 / 60, rem % 60)
}

/// Алгоритм Говарда Хиннанта: число дней от 1970-01-01 -> дата.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quoting_survives_apostrophes() {
        assert_eq!(quote("a'b"), "'a'\\''b'");
        assert_eq!(quote("my dir"), "'my dir'");
    }

    #[test]
    fn commands_are_built_per_codec() {
        assert_eq!(pack_command("/var", "www", Codec::Zstd), "tar -C '/var' -cf - 'www' | zstd -T0 -3 -q");
        assert!(pack_command("/var", "www", Codec::Gzip).ends_with("| gzip -c"));
        assert!(unpack_command("/srv/x", Codec::Zstd).contains("zstd -dc | tar -C '/srv/x' -xf -"));
        assert!(unpack_command("/srv/x", Codec::None).starts_with("mkdir -p '/srv/x' && tar"));
    }

    #[test]
    fn codec_from_name() {
        assert_eq!(Codec::from_file_name("a.TAR.ZST"), Some(Codec::Zstd));
        assert_eq!(Codec::from_file_name("a.tgz"), Some(Codec::Gzip));
        assert_eq!(Codec::from_file_name("a.tar"), Some(Codec::None));
        assert_eq!(Codec::from_file_name("a.zip"), None);
    }

    #[test]
    fn date_conversion() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(20_428), (2025, 12, 6));
    }

    #[test]
    fn exit_codes() {
        assert!(check_exit(Some(0), b"").is_ok());
        assert!(check_exit(Some(1), b"tar: x: file changed as we read it").is_ok());
        assert!(check_exit(Some(2), b"tar: boom").is_err());
        assert!(check_exit(None, b"").is_err());
    }
}

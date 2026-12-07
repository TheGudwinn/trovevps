//! SFTP: просмотр, правки и передача файлов поверх общего SSH-подключения.

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use russh_sftp::client::SftpSession;
use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::error::{AppError, AppResult};
use crate::ssh::Session;

/// Максимальный размер файла, который открывается в редакторе.
pub const EDIT_LIMIT: u64 = 5 * 1024 * 1024;
const CHUNK: usize = 128 * 1024;
const PART_SUFFIX: &str = ".vpsdesk-part";

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    /// "dir" | "file" | "link" | "other"
    pub kind: &'static str,
    /// Для ссылки: указывает ли она на каталог.
    pub target_is_dir: bool,
    pub size: u64,
    pub mtime: Option<u64>,
    /// Права доступа (младшие 12 бит).
    pub mode: Option<u32>,
    pub owner: Option<String>,
}

fn sftp_err(e: russh_sftp::client::error::Error) -> AppError {
    use russh_sftp::client::error::Error as E;
    use russh_sftp::protocol::StatusCode as S;
    match e {
        E::Status(st) => match st.status_code {
            S::NoSuchFile => AppError::NotFound("такого файла или папки нет".into()),
            S::PermissionDenied => AppError::Ssh("Недостаточно прав для этой операции.".into()),
            S::OpUnsupported => AppError::Ssh("Сервер не поддерживает эту операцию.".into()),
            _ => AppError::Ssh(format!("Сервер отклонил операцию: {}", st.error_message)),
        },
        E::Timeout => AppError::Ssh("Сервер слишком долго не отвечает.".into()),
        other => AppError::Ssh(format!("Ошибка SFTP: {other}")),
    }
}

trait Ctx<T> {
    fn ctx(self) -> AppResult<T>;
}
impl<T> Ctx<T> for Result<T, russh_sftp::client::error::Error> {
    fn ctx(self) -> AppResult<T> {
        self.map_err(sftp_err)
    }
}

/// Открывает SFTP-подсистему на уже установленном SSH-подключении.
pub async fn open(session: &Session) -> AppResult<SftpSession> {
    let channel = session
        .channel_open_session()
        .await
        .map_err(|e| AppError::Ssh(format!("Не удалось открыть канал: {e}")))?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| AppError::Ssh(format!("Сервер не принял подсистему SFTP: {e}")))?;
    SftpSession::new(channel.into_stream()).await.ctx()
}

/// Соединяет путь и имя по правилам POSIX.
pub fn join(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

/// Имя последнего элемента пути.
pub fn base_name(path: &str) -> &str {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or(path)
}

/// Родительская папка пути (для "/" остаётся "/").
pub fn parent(path: &str) -> String {
    let t = path.trim_end_matches('/');
    match t.rfind('/') {
        Some(0) | None => "/".to_string(),
        Some(i) => t[..i].to_string(),
    }
}

fn check_name(name: &str) -> AppResult<()> {
    if name.is_empty() || name == "." || name == ".." || name.contains('/') || name.contains('\0') {
        return Err(AppError::Invalid("Недопустимое имя: оно пустое или содержит «/».".into()));
    }
    Ok(())
}

/// Защита от удаления корня и пустых путей.
fn check_removable(path: &str) -> AppResult<()> {
    let t = path.trim_end_matches('/');
    if t.is_empty() || t == "." || t == ".." || !path.starts_with('/') {
        return Err(AppError::Invalid("Удаление корня и относительных путей запрещено.".into()));
    }
    Ok(())
}

fn kind_of(ft: russh_sftp::protocol::FileType) -> &'static str {
    use russh_sftp::protocol::FileType as F;
    match ft {
        F::Dir => "dir",
        F::File => "file",
        F::Symlink => "link",
        _ => "other",
    }
}

fn entry_from(dir: &str, name: String, attrs: &russh_sftp::protocol::FileAttributes) -> Entry {
    Entry {
        path: join(dir, &name),
        kind: kind_of(attrs.file_type()),
        target_is_dir: false,
        size: attrs.len(),
        mtime: attrs.mtime.map(u64::from),
        mode: attrs.permissions.map(|p| p & 0o7777),
        owner: attrs.user.clone().or_else(|| attrs.uid.map(|u| u.to_string())),
        name,
    }
}

pub fn sort_entries(list: &mut [Entry]) {
    list.sort_by(|a, b| {
        let da = a.kind == "dir" || a.target_is_dir;
        let db = b.kind == "dir" || b.target_is_dir;
        db.cmp(&da).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
}

pub async fn home(sftp: &SftpSession) -> AppResult<String> {
    Ok(sftp.canonicalize(".").await.ctx()?.to_string())
}

pub async fn list(sftp: &SftpSession, path: &str) -> AppResult<Vec<Entry>> {
    let mut out = Vec::new();
    for e in sftp.read_dir(path).await.ctx()? {
        let name = e.file_name().to_string();
        if name == "." || name == ".." {
            continue;
        }
        let mut entry = entry_from(path, name, &e.metadata());
        if entry.kind == "link" {
            if let Ok(m) = sftp.metadata(entry.path.as_str()).await {
                entry.target_is_dir = m.is_dir();
            }
        }
        out.push(entry);
    }
    sort_entries(&mut out);
    Ok(out)
}

pub async fn mkdir(sftp: &SftpSession, dir: &str, name: &str) -> AppResult<()> {
    check_name(name)?;
    sftp.create_dir(join(dir, name)).await.ctx()
}

pub async fn rename(sftp: &SftpSession, path: &str, new_name: &str) -> AppResult<()> {
    check_name(new_name)?;
    check_removable(path)?;
    let to = join(&parent(path), new_name);
    if sftp.try_exists(to.as_str()).await.ctx()? {
        return Err(AppError::Invalid(format!("«{new_name}» уже существует в этой папке.")));
    }
    sftp.rename(path, to).await.ctx()
}

/// Перемещает в другую папку, не затирая существующее.
pub async fn move_to(sftp: &SftpSession, path: &str, dest_dir: &str) -> AppResult<()> {
    check_removable(path)?;
    let to = join(dest_dir, base_name(path));
    if to == path {
        return Ok(());
    }
    if to.starts_with(&format!("{}/", path.trim_end_matches('/'))) {
        return Err(AppError::Invalid("Нельзя переместить папку внутрь самой себя.".into()));
    }
    if sftp.try_exists(to.as_str()).await.ctx()? {
        return Err(AppError::Invalid(format!("В целевой папке уже есть «{}».", base_name(path))));
    }
    sftp.rename(path, to).await.ctx()
}

pub async fn chmod(sftp: &SftpSession, path: &str, mode: u32) -> AppResult<()> {
    if mode > 0o7777 {
        return Err(AppError::Invalid("Права должны быть в пределах 0000–7777.".into()));
    }
    let mut attrs = russh_sftp::protocol::FileAttributes::empty();
    attrs.permissions = Some(mode);
    sftp.set_metadata(path, attrs).await.ctx()
}

pub async fn symlink(sftp: &SftpSession, dir: &str, name: &str, target: &str) -> AppResult<()> {
    check_name(name)?;
    if target.is_empty() {
        return Err(AppError::Invalid("Укажите, на что должна указывать ссылка.".into()));
    }
    sftp.symlink(join(dir, name), target).await.ctx()
}

/// Удаляет файл или папку со всем содержимым. Ссылки удаляются сами, по ним не идём.
pub async fn remove(sftp: &SftpSession, path: &str) -> AppResult<()> {
    check_removable(path)?;
    let t = path.trim_end_matches('/').to_string();
    remove_inner(sftp, &t).await
}

fn remove_inner<'a>(
    sftp: &'a SftpSession,
    path: &'a str,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = AppResult<()>> + Send + 'a>> {
    Box::pin(async move {
        let meta = sftp.symlink_metadata(path).await.ctx()?;
        if meta.is_dir() {
            for e in sftp.read_dir(path).await.ctx()? {
                let name = e.file_name().to_string();
                if name == "." || name == ".." {
                    continue;
                }
                remove_inner(sftp, &join(path, &name)).await?;
            }
            sftp.remove_dir(path).await.ctx()
        } else {
            sftp.remove_file(path).await.ctx()
        }
    })
}

/// Читает текстовый файл для редактора.
pub async fn read_text(sftp: &SftpSession, path: &str) -> AppResult<String> {
    let meta = sftp.metadata(path).await.ctx()?;
    if meta.is_dir() {
        return Err(AppError::Invalid("Это папка, а не файл.".into()));
    }
    if meta.len() > EDIT_LIMIT {
        return Err(AppError::Invalid(format!(
            "Файл больше {} МБ, в редакторе он не откроется. Скачайте его.",
            EDIT_LIMIT / 1024 / 1024
        )));
    }
    let bytes = sftp.read(path).await.ctx()?;
    if bytes.contains(&0) {
        return Err(AppError::Invalid("Похоже, это не текстовый файл.".into()));
    }
    String::from_utf8(bytes).map_err(|_| AppError::Invalid("Файл не в кодировке UTF-8, редактор его не откроет.".into()))
}

/// Сохраняет файл. Перед перезаписью рядом остаётся копия `имя.bak`.
pub async fn write_text(sftp: &SftpSession, path: &str, content: &str, backup: bool) -> AppResult<()> {
    if backup && sftp.try_exists(path).await.ctx()? {
        let meta = sftp.metadata(path).await.ctx()?;
        if meta.len() <= EDIT_LIMIT {
            let old = sftp.read(path).await.ctx()?;
            sftp.write(format!("{path}.bak"), &old).await.ctx()?;
        }
    }
    sftp.write(path, content.as_bytes()).await.ctx()
}

// ---------- Передача файлов ----------

/// Прогресс передачи: накопленные байты и признак отмены.
pub struct Flow {
    pub cancel: Arc<AtomicBool>,
    pub on_bytes: Box<dyn Fn(u64) + Send + Sync>,
}

impl Flow {
    fn check(&self) -> AppResult<()> {
        if self.cancel.load(Ordering::Relaxed) {
            Err(AppError::Internal("cancelled".into()))
        } else {
            Ok(())
        }
    }
}

pub fn is_cancelled(e: &AppError) -> bool {
    matches!(e, AppError::Internal(m) if m == "cancelled")
}

fn io_err(what: &str, e: std::io::Error) -> AppError {
    AppError::Internal(format!("{what}: {e}"))
}

/// Размер всего, что будет передано: нужен для общего прогресса.
pub fn local_size(path: &Path) -> u64 {
    let Ok(meta) = std::fs::symlink_metadata(path) else { return 0 };
    if meta.is_dir() {
        std::fs::read_dir(path)
            .map(|rd| rd.flatten().map(|e| local_size(&e.path())).sum())
            .unwrap_or(0)
    } else if meta.is_file() {
        meta.len()
    } else {
        0
    }
}

pub fn remote_size<'a>(
    sftp: &'a SftpSession,
    path: &'a str,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = u64> + Send + 'a>> {
    Box::pin(async move {
        let Ok(meta) = sftp.symlink_metadata(path).await else { return 0 };
        if meta.is_dir() {
            let Ok(rd) = sftp.read_dir(path).await else { return 0 };
            let mut sum = 0;
            for e in rd {
                let n = e.file_name().to_string();
                if n != "." && n != ".." {
                    sum += remote_size(sftp, &join(path, &n)).await;
                }
            }
            sum
        } else if meta.is_symlink() {
            0
        } else {
            meta.len()
        }
    })
}

/// Загружает файл или папку на сервер. Файлы пишутся во временный `.vpsdesk-part` и переименовываются в конце.
pub fn upload<'a>(
    sftp: &'a SftpSession,
    local: &'a Path,
    remote: &'a str,
    flow: &'a Flow,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = AppResult<()>> + Send + 'a>> {
    Box::pin(async move {
        flow.check()?;
        let meta = tokio::fs::symlink_metadata(local).await.map_err(|e| io_err("Не удалось прочитать локальный файл", e))?;
        if meta.is_dir() {
            if !sftp.try_exists(remote).await.ctx()? {
                sftp.create_dir(remote).await.ctx()?;
            }
            let mut rd = tokio::fs::read_dir(local).await.map_err(|e| io_err("Не удалось прочитать локальную папку", e))?;
            while let Some(e) = rd.next_entry().await.map_err(|e| io_err("Не удалось прочитать локальную папку", e))? {
                let name = e.file_name().to_string_lossy().to_string();
                upload(sftp, &e.path(), &join(remote, &name), flow).await?;
            }
            return Ok(());
        }
        if !meta.is_file() {
            return Ok(()); // ссылки и устройства пропускаем
        }
        let tmp = format!("{remote}{PART_SUFFIX}");
        let result = upload_file(sftp, local, &tmp, flow).await;
        if let Err(e) = result {
            let _ = sftp.remove_file(tmp.as_str()).await;
            return Err(e);
        }
        if sftp.try_exists(remote).await.ctx()? {
            sftp.remove_file(remote).await.ctx()?;
        }
        sftp.rename(tmp, remote).await.ctx()
    })
}

async fn upload_file(sftp: &SftpSession, local: &Path, tmp: &str, flow: &Flow) -> AppResult<()> {
    let mut src = tokio::fs::File::open(local).await.map_err(|e| io_err("Не удалось открыть файл", e))?;
    let mut dst = sftp.create(tmp).await.ctx()?;
    let mut buf = vec![0u8; CHUNK];
    loop {
        flow.check()?;
        let n = src.read(&mut buf).await.map_err(|e| io_err("Ошибка чтения файла", e))?;
        if n == 0 {
            break;
        }
        dst.write_all(&buf[..n]).await.map_err(|e| AppError::Ssh(format!("Ошибка записи на сервер: {e}")))?;
        (flow.on_bytes)(n as u64);
    }
    dst.shutdown().await.map_err(|e| AppError::Ssh(format!("Не удалось закрыть файл на сервере: {e}")))
}

/// Скачивает файл или папку. Ссылки на сервере пропускаются.
pub fn download<'a>(
    sftp: &'a SftpSession,
    remote: &'a str,
    local: &'a Path,
    flow: &'a Flow,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = AppResult<()>> + Send + 'a>> {
    Box::pin(async move {
        flow.check()?;
        let meta = sftp.symlink_metadata(remote).await.ctx()?;
        if meta.is_dir() {
            tokio::fs::create_dir_all(local).await.map_err(|e| io_err("Не удалось создать папку", e))?;
            for e in sftp.read_dir(remote).await.ctx()? {
                let name = e.file_name().to_string();
                if name == "." || name == ".." {
                    continue;
                }
                download(sftp, &join(remote, &name), &local.join(sanitize_local(&name)), flow).await?;
            }
            return Ok(());
        }
        if meta.is_symlink() {
            return Ok(());
        }
        let mut tmp = local.as_os_str().to_owned();
        tmp.push(PART_SUFFIX);
        let tmp = std::path::PathBuf::from(tmp);
        let res = download_file(sftp, remote, &tmp, flow).await;
        if let Err(e) = res {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(e);
        }
        if tokio::fs::try_exists(local).await.unwrap_or(false) {
            tokio::fs::remove_file(local).await.map_err(|e| io_err("Не удалось заменить локальный файл", e))?;
        }
        tokio::fs::rename(&tmp, local).await.map_err(|e| io_err("Не удалось сохранить файл", e))
    })
}

async fn download_file(sftp: &SftpSession, remote: &str, tmp: &Path, flow: &Flow) -> AppResult<()> {
    let mut src = sftp.open(remote).await.ctx()?;
    if let Some(dir) = tmp.parent() {
        tokio::fs::create_dir_all(dir).await.map_err(|e| io_err("Не удалось создать папку", e))?;
    }
    let mut dst = tokio::fs::File::create(tmp).await.map_err(|e| io_err("Не удалось создать файл", e))?;
    let mut buf = vec![0u8; CHUNK];
    loop {
        flow.check()?;
        let n = src.read(&mut buf).await.map_err(|e| AppError::Ssh(format!("Ошибка чтения с сервера: {e}")))?;
        if n == 0 {
            break;
        }
        dst.write_all(&buf[..n]).await.map_err(|e| io_err("Ошибка записи файла", e))?;
        (flow.on_bytes)(n as u64);
    }
    dst.flush().await.map_err(|e| io_err("Ошибка записи файла", e))
}

/// Имена с сервера могут содержать символы, недопустимые в Windows.
pub fn sanitize_local(name: &str) -> String {
    let s: String = name.chars().map(|c| if "<>:\"\\|?*".contains(c) || (c as u32) < 32 { '_' } else { c }).collect();
    let s = s.trim_end_matches([' ', '.']).to_string();
    if s.is_empty() {
        "_".into()
    } else {
        s
    }
}

// ---------- Локальные файлы ----------

pub fn local_list(path: &str) -> AppResult<Vec<Entry>> {
    let rd = std::fs::read_dir(path).map_err(|e| AppError::Invalid(format!("Не удалось открыть папку: {e}")))?;
    let mut out = Vec::new();
    for e in rd.flatten() {
        let Ok(meta) = e.metadata() else { continue };
        let name = e.file_name().to_string_lossy().to_string();
        let mtime = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs());
        let is_link = e.file_type().map(|t| t.is_symlink()).unwrap_or(false);
        out.push(Entry {
            path: e.path().to_string_lossy().to_string(),
            kind: if meta.is_dir() {
                "dir"
            } else if meta.is_file() {
                "file"
            } else if is_link {
                "link"
            } else {
                "other"
            },
            target_is_dir: false,
            size: if meta.is_file() { meta.len() } else { 0 },
            mtime,
            mode: None,
            owner: None,
            name,
        });
    }
    sort_entries(&mut out);
    Ok(out)
}

pub fn local_roots() -> Vec<String> {
    #[cfg(windows)]
    {
        ('A'..='Z').map(|c| format!("{c}:\\")).filter(|p| Path::new(p).exists()).collect()
    }
    #[cfg(not(windows))]
    {
        vec!["/".to_string()]
    }
}

pub fn local_home() -> String {
    std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| local_roots().into_iter().next().unwrap_or_default())
}

/// Кэш SFTP-сессий по серверам.
#[derive(Default)]
pub struct SftpPool {
    map: tokio::sync::Mutex<HashMap<String, Arc<SftpSession>>>,
}

impl SftpPool {
    pub async fn get(&self, id: &str) -> Option<Arc<SftpSession>> {
        self.map.lock().await.get(id).cloned()
    }
    pub async fn put(&self, id: &str, s: Arc<SftpSession>) {
        self.map.lock().await.insert(id.to_string(), s);
    }
    pub async fn evict(&self, id: &str) {
        self.map.lock().await.remove(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_helpers() {
        assert_eq!(join("/", "a"), "/a");
        assert_eq!(join("/var/www", "x.txt"), "/var/www/x.txt");
        assert_eq!(parent("/var/www/x"), "/var/www");
        assert_eq!(parent("/var"), "/");
        assert_eq!(parent("/"), "/");
        assert_eq!(base_name("/var/www/"), "www");
    }

    #[test]
    fn dangerous_paths_rejected() {
        for p in ["/", "//", "", ".", "..", "relative/dir"] {
            assert!(check_removable(p).is_err(), "{p}");
        }
        assert!(check_removable("/tmp/x").is_ok());
        for n in ["", ".", "..", "a/b"] {
            assert!(check_name(n).is_err(), "{n}");
        }
        assert!(check_name("файл с пробелом.txt").is_ok());
    }

    #[test]
    fn local_names_are_made_safe() {
        assert_eq!(sanitize_local("a:b?c"), "a_b_c");
        assert_eq!(sanitize_local("name. "), "name");
        assert_eq!(sanitize_local("..."), "_");
    }

    #[test]
    fn dirs_sort_first_case_insensitive() {
        let mk = |n: &str, k: &'static str| Entry {
            name: n.into(),
            path: n.into(),
            kind: k,
            target_is_dir: false,
            size: 0,
            mtime: None,
            mode: None,
            owner: None,
        };
        let mut v = vec![mk("b.txt", "file"), mk("Zeta", "dir"), mk("a.txt", "file"), mk("alpha", "dir")];
        sort_entries(&mut v);
        let names: Vec<_> = v.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["alpha", "Zeta", "a.txt", "b.txt"]);
    }

    #[test]
    fn local_roundtrip_listing_and_size() {
        let dir = std::env::temp_dir().join(format!("vpsdesk-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("a.txt"), b"hello").unwrap();
        std::fs::write(dir.join("sub").join("b.txt"), b"12345678").unwrap();
        assert_eq!(local_size(&dir), 13);
        let list = local_list(dir.to_str().unwrap()).unwrap();
        assert_eq!(list[0].name, "sub");
        assert_eq!(list[1].name, "a.txt");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

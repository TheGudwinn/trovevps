use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use russh_sftp::client::SftpSession;
use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::archive;
use crate::audit;
use crate::commands::servers::session_for;
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::sftp::{self, Entry, Flow, SftpPool};
use crate::ssh::SshPool;
use crate::tasks::{TaskInfo, Tasks, Throttle};

/// SFTP-сессия сервера: из кэша или новая. При сбое кэш сбрасывается.
pub(crate) async fn sftp_for(db: &Db, pool: &SshPool, sftps: &SftpPool, id: &str) -> AppResult<Arc<SftpSession>> {
    if let Some(s) = sftps.get(id).await {
        // Пока жив SSH-канал сервера, жива и SFTP-сессия поверх него.
        if pool.cached(id).await.is_some() {
            return Ok(s);
        }
        sftps.evict(id).await;
    }
    let ssh = session_for(db, pool, id).await?;
    let s = Arc::new(sftp::open(&ssh).await?);
    sftps.put(id, s.clone()).await;
    Ok(s)
}

fn log(db: &Db, server_id: &str, action: &str, target: &str, res: &AppResult<()>) {
    let _ = db.with(|c| match res {
        Ok(_) => audit::log(c, Some(server_id), action, Some(target), "ok", None),
        Err(e) => audit::log(c, Some(server_id), action, Some(target), "error", Some(&e.to_string())),
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub path: String,
    pub entries: Vec<Entry>,
}

#[tauri::command]
pub async fn sftp_list(
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    sftps: State<'_, SftpPool>,
    server_id: String,
    path: Option<String>,
) -> AppResult<Listing> {
    let s = sftp_for(&db, &pool, &sftps, &server_id).await?;
    let res: AppResult<Listing> = async {
        let path = match path.filter(|p| !p.is_empty()) {
            Some(p) => p,
            None => sftp::home(&s).await?,
        };
        let entries = sftp::list(&s, &path).await?;
        Ok(Listing { path, entries })
    }
    .await;
    res
}

macro_rules! simple_op {
    ($name:ident, $action:literal, ($($arg:ident: $ty:ty),*), |$s:ident| $body:expr, $target:expr) => {
        #[tauri::command]
        pub async fn $name(
            db: State<'_, Db>,
            pool: State<'_, SshPool>,
            sftps: State<'_, SftpPool>,
            server_id: String,
            $($arg: $ty),*
        ) -> AppResult<()> {
            let $s = sftp_for(&db, &pool, &sftps, &server_id).await?;
            let res: AppResult<()> = $body.await;
            log(&db, &server_id, $action, &$target, &res);
            res
        }
    };
}

simple_op!(sftp_mkdir, "sftp.mkdir", (dir: String, name: String), |s| sftp::mkdir(&s, &dir, &name), format!("{dir}/{name}"));
simple_op!(sftp_rename, "sftp.rename", (path: String, new_name: String), |s| sftp::rename(&s, &path, &new_name), path);
simple_op!(sftp_move, "sftp.move", (path: String, dest_dir: String), |s| sftp::move_to(&s, &path, &dest_dir), format!("{path} -> {dest_dir}"));
simple_op!(sftp_remove, "sftp.remove", (path: String), |s| sftp::remove(&s, &path), path);
simple_op!(sftp_chmod, "sftp.chmod", (path: String, mode: u32), |s| sftp::chmod(&s, &path, mode), format!("{path} {mode:o}"));
simple_op!(sftp_symlink, "sftp.symlink", (dir: String, name: String, target: String), |s| sftp::symlink(&s, &dir, &name, &target), format!("{dir}/{name} -> {target}"));

#[tauri::command]
pub async fn sftp_read_text(
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    sftps: State<'_, SftpPool>,
    server_id: String,
    path: String,
) -> AppResult<String> {
    let s = sftp_for(&db, &pool, &sftps, &server_id).await?;
    sftp::read_text(&s, &path).await
}

#[tauri::command]
pub async fn sftp_write_text(
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    sftps: State<'_, SftpPool>,
    server_id: String,
    path: String,
    content: String,
    backup: bool,
) -> AppResult<()> {
    let s = sftp_for(&db, &pool, &sftps, &server_id).await?;
    let res = sftp::write_text(&s, &path, &content, backup).await;
    log(&db, &server_id, "sftp.write", &path, &res);
    res
}

// ---------- Закладки ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: String,
    pub server_id: String,
    pub path: String,
    pub title: String,
}

#[tauri::command]
pub fn bookmarks_list(db: State<'_, Db>, server_id: String) -> AppResult<Vec<Bookmark>> {
    db.with(|c| {
        let mut st = c.prepare("SELECT id, server_id, path, title FROM bookmarks WHERE server_id = ?1 ORDER BY title COLLATE NOCASE")?;
        let rows = st.query_map([&server_id], |r| {
            Ok(Bookmark { id: r.get(0)?, server_id: r.get(1)?, path: r.get(2)?, title: r.get(3)? })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    })
}

#[tauri::command]
pub fn bookmarks_add(db: State<'_, Db>, server_id: String, path: String, title: String) -> AppResult<Bookmark> {
    if !path.starts_with('/') {
        return Err(AppError::Invalid("Закладка должна вести на абсолютный путь.".into()));
    }
    let title = if title.trim().is_empty() { sftp::base_name(&path).to_string() } else { title.trim().to_string() };
    let title = if title.is_empty() { "/".to_string() } else { title };
    let id = uuid::Uuid::new_v4().to_string();
    db.with(|c| {
        c.execute(
            "INSERT INTO bookmarks (id, server_id, path, title) VALUES (?1, ?2, ?3, ?4)",
            rusqlite::params![id, server_id, path, title],
        )?;
        Ok(())
    })?;
    Ok(Bookmark { id, server_id, path, title })
}

#[tauri::command]
pub fn bookmarks_delete(db: State<'_, Db>, id: String) -> AppResult<()> {
    db.with(|c| {
        c.execute("DELETE FROM bookmarks WHERE id = ?1", [&id])?;
        Ok(())
    })
}

// ---------- Передачи ----------

pub(crate) fn make_flow(app: &AppHandle, tasks: &Arc<Tasks>, id: &str, cancel: Arc<std::sync::atomic::AtomicBool>) -> Flow {
    let done = Arc::new(AtomicU64::new(0));
    let throttle = Throttle::new();
    let (app, tasks, id) = (app.clone(), tasks.clone(), id.to_string());
    Flow {
        cancel,
        on_bytes: Box::new(move |n| {
            let total_done = done.fetch_add(n, Ordering::Relaxed) + n;
            if throttle.ready() {
                tasks.update(&app, &id, |t| t.done = total_done);
            }
        }),
    }
}

/// Как `finish`, но для задач без известного размера: итог берётся из переданных байтов.
pub(crate) fn finish_unsized(app: &AppHandle, tasks: &Tasks, id: &str, res: AppResult<()>) {
    tasks.update(app, id, |t| match &res {
        Ok(_) => t.state = "done",
        Err(e) if sftp::is_cancelled(e) => t.state = "cancelled",
        Err(e) => {
            t.state = "error";
            t.error = Some(e.to_string());
        }
    });
}

fn finish(app: &AppHandle, tasks: &Tasks, id: &str, res: AppResult<()>) {
    tasks.update(app, id, |t| match &res {
        Ok(_) => {
            t.state = "done";
            t.done = t.total;
        }
        Err(e) if sftp::is_cancelled(e) => t.state = "cancelled",
        Err(e) => {
            t.state = "error";
            t.error = Some(e.to_string());
        }
    });
}

/// Загрузка локальных файлов/папок в папку на сервере. Возвращает id задач.
#[tauri::command]
pub async fn transfer_upload(
    app: AppHandle,
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    sftps: State<'_, SftpPool>,
    tasks: State<'_, Arc<Tasks>>,
    server_id: String,
    local_paths: Vec<String>,
    remote_dir: String,
) -> AppResult<Vec<String>> {
    let s = sftp_for(&db, &pool, &sftps, &server_id).await?;
    let mut ids = Vec::new();
    for lp in local_paths {
        let local = PathBuf::from(&lp);
        let name = local.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "файл".into());
        let remote = sftp::join(&remote_dir, &name);
        let total = sftp::local_size(&local);
        let (id, cancel) = tasks.start(&app, "upload", name, server_id.clone(), total);
        ids.push(id.clone());
        let (s, app, tasks, server_id) = (s.clone(), app.clone(), tasks.inner().clone(), server_id.clone());
        let flow = make_flow(&app, &tasks, &id, cancel);
        let audit_target = format!("{lp} -> {remote}");
        tauri::async_runtime::spawn(async move {
            let res = sftp::upload(&s, &local, &remote, &flow).await;
            log(&app.state::<Db>(), &server_id, "sftp.upload", &audit_target, &res);
            finish(&app, &tasks, &id, res);
        });
    }
    Ok(ids)
}

/// Скачивание файлов/папок сервера в локальную папку.
#[tauri::command]
pub async fn transfer_download(
    app: AppHandle,
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    sftps: State<'_, SftpPool>,
    tasks: State<'_, Arc<Tasks>>,
    server_id: String,
    remote_paths: Vec<String>,
    local_dir: String,
) -> AppResult<Vec<String>> {
    let s = sftp_for(&db, &pool, &sftps, &server_id).await?;
    let mut ids = Vec::new();
    for rp in remote_paths {
        let name = sftp::base_name(&rp).to_string();
        let local = PathBuf::from(&local_dir).join(sftp::sanitize_local(&name));
        let total = sftp::remote_size(&s, &rp).await;
        let (id, cancel) = tasks.start(&app, "download", name, server_id.clone(), total);
        ids.push(id.clone());
        let (s, app, tasks, server_id) = (s.clone(), app.clone(), tasks.inner().clone(), server_id.clone());
        let flow = make_flow(&app, &tasks, &id, cancel);
        let audit_target = format!("{rp} -> {}", local.display());
        tauri::async_runtime::spawn(async move {
            let res = sftp::download(&s, &rp, &local, &flow).await;
            log(&app.state::<Db>(), &server_id, "sftp.download", &audit_target, &res);
            finish(&app, &tasks, &id, res);
        });
    }
    Ok(ids)
}

/// Скачивание папки одним архивом (tar | zstd/gzip потоком, без временных файлов на сервере).
#[tauri::command]
pub async fn transfer_download_archive(
    app: AppHandle,
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    tasks: State<'_, Arc<Tasks>>,
    server_id: String,
    remote_path: String,
    local_dir: String,
) -> AppResult<String> {
    let ssh = session_for(&db, &pool, &server_id).await?;
    let codec = archive::detect_codec(&ssh).await;
    let title = format!("{} ({})", sftp::base_name(&remote_path), codec.extension().trim_start_matches('.'));
    // Итоговый размер неизвестен заранее: показываем только число переданных байт.
    let (id, cancel) = tasks.start(&app, "download", title, server_id.clone(), 0);
    let flow = make_flow(&app, tasks.inner(), &id, cancel);
    let (app2, tasks2, id2) = (app.clone(), tasks.inner().clone(), id.clone());
    tauri::async_runtime::spawn(async move {
        let res = archive::download(&ssh, &remote_path, std::path::Path::new(&local_dir), codec, &flow).await;
        let target = format!("{remote_path} -> {}", res.as_ref().map(|p| p.display().to_string()).unwrap_or_default());
        let res = res.map(|_| ());
        log(&app2.state::<Db>(), &server_id, "archive.download", &target, &res);
        finish_unsized(&app2, &tasks2, &id2, res);
    });
    Ok(id)
}

/// Загрузка локального архива и распаковка в папку на сервере.
#[tauri::command]
pub async fn transfer_upload_archive(
    app: AppHandle,
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    tasks: State<'_, Arc<Tasks>>,
    server_id: String,
    local_path: String,
    remote_dir: String,
) -> AppResult<String> {
    let ssh = session_for(&db, &pool, &server_id).await?;
    let local = PathBuf::from(&local_path);
    let total = std::fs::metadata(&local).map(|m| m.len()).unwrap_or(0);
    let name = local.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let (id, cancel) = tasks.start(&app, "upload", format!("{name} → распаковка"), server_id.clone(), total);
    let flow = make_flow(&app, tasks.inner(), &id, cancel);
    let (app2, tasks2, id2) = (app.clone(), tasks.inner().clone(), id.clone());
    tauri::async_runtime::spawn(async move {
        let res = archive::upload_extract(&ssh, &local, &remote_dir, &flow).await;
        log(&app2.state::<Db>(), &server_id, "archive.upload", &format!("{local_path} -> {remote_dir}"), &res);
        finish(&app2, &tasks2, &id2, res);
    });
    Ok(id)
}

#[tauri::command]
pub fn tasks_list(tasks: State<'_, Arc<Tasks>>) -> Vec<TaskInfo> {
    tasks.list()
}

#[tauri::command]
pub fn tasks_cancel(tasks: State<'_, Arc<Tasks>>, id: String) {
    tasks.cancel(&id);
}

#[tauri::command]
pub fn tasks_clear(tasks: State<'_, Arc<Tasks>>) {
    tasks.clear_finished();
}

// ---------- Локальные файлы ----------

#[tauri::command]
pub fn fs_list(path: String) -> AppResult<Listing> {
    let entries = sftp::local_list(&path)?;
    Ok(Listing { path, entries })
}

#[tauri::command]
pub fn fs_home() -> String {
    sftp::local_home()
}

#[tauri::command]
pub fn fs_roots() -> Vec<String> {
    sftp::local_roots()
}

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use tauri::{AppHandle, Manager, State};

use crate::archive;
use crate::audit;
use crate::commands::servers::session_for;
use crate::commands::sftp::{finish_unsized, make_flow};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::git::{self, Repo};
use crate::ssh::{self, SshPool};
use crate::tasks::Tasks;

#[tauri::command]
pub fn git_default_roots() -> Vec<String> {
    git::DEFAULT_ROOTS.iter().map(|s| s.to_string()).collect()
}

#[tauri::command]
pub async fn git_scan(db: State<'_, Db>, pool: State<'_, SshPool>, server_id: String, roots: Vec<String>) -> AppResult<Vec<Repo>> {
    git::check_roots(&roots)?;
    let ssh = session_for(&db, &pool, &server_id).await?;
    let probe = ssh::exec(&ssh, "command -v git >/dev/null 2>&1 && echo yes || echo no", Duration::from_secs(15)).await?;
    if probe.stdout.trim() != "yes" {
        return Err(AppError::Invalid("На сервере не установлен git.".into()));
    }
    let out = ssh::exec(&ssh, &git::scan_command(&roots), Duration::from_secs(120)).await?;
    Ok(git::parse_scan(&out.stdout))
}

/// Выгружает выбранные репозитории в `.bundle` по одному в локальную папку. Одна задача на всю пачку.
#[tauri::command]
pub async fn git_bundle(
    app: AppHandle,
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    tasks: State<'_, Arc<Tasks>>,
    server_id: String,
    repos: Vec<String>,
    local_dir: String,
) -> AppResult<String> {
    if repos.is_empty() {
        return Err(AppError::Invalid("Выберите хотя бы один репозиторий.".into()));
    }
    if repos.iter().any(|r| !r.starts_with('/') || r.chars().any(|c| c.is_control())) {
        return Err(AppError::Invalid("Пути репозиториев должны быть абсолютными.".into()));
    }
    let dir = PathBuf::from(local_dir.trim());
    if local_dir.trim().is_empty() {
        return Err(AppError::Invalid("Укажите локальную папку для файлов.".into()));
    }
    tokio::fs::create_dir_all(&dir).await.map_err(|e| AppError::Internal(format!("Не удалось создать папку: {e}")))?;
    let ssh = session_for(&db, &pool, &server_id).await?;
    let title = if repos.len() == 1 { format!("git bundle: {}", crate::sftp::base_name(&repos[0])) } else { format!("git bundle: {} репозиториев", repos.len()) };
    let (id, cancel) = tasks.start(&app, "download", title, server_id.clone(), 0);
    let flow = make_flow(&app, tasks.inner(), &id, cancel);
    let (app2, tasks2, id2) = (app.clone(), tasks.inner().clone(), id.clone());
    tauri::async_runtime::spawn(async move {
        let stamp = archive::timestamp();
        let mut failed: Vec<String> = Vec::new();
        let mut cancelled = false;
        for repo in &repos {
            let target = dir.join(git::bundle_file_name(repo, &stamp));
            let mut part = target.as_os_str().to_owned();
            part.push(".vpsdesk-part");
            let part = PathBuf::from(part);
            let res = archive::run_download(&ssh, &git::bundle_command(repo), &part, &flow).await;
            let res = match res {
                Ok(()) => tokio::fs::rename(&part, &target).await.map_err(|e| AppError::Internal(format!("Не удалось сохранить файл: {e}"))),
                Err(e) => {
                    let _ = tokio::fs::remove_file(&part).await;
                    Err(e)
                }
            };
            let detail = format!("{repo} -> {}", target.display());
            let _ = app2.state::<Db>().with(|c| match &res {
                Ok(_) => audit::log(c, Some(&server_id), "git.bundle", Some(&detail), "ok", None),
                Err(e) => audit::log(c, Some(&server_id), "git.bundle", Some(&detail), "error", Some(&e.to_string())),
            });
            match res {
                Ok(()) => {}
                Err(e) if crate::sftp::is_cancelled(&e) => {
                    cancelled = true;
                    break;
                }
                Err(e) => failed.push(format!("{}: {}", crate::sftp::base_name(repo), e)),
            }
        }
        let res = if cancelled {
            Err(AppError::Internal("cancelled".into()))
        } else if failed.is_empty() {
            Ok(())
        } else {
            Err(AppError::Ssh(format!("Не удалось выгрузить: {}", failed.join("; "))))
        };
        finish_unsized(&app2, &tasks2, &id2, res);
    });
    Ok(id)
}

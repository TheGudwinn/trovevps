use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::State;

use crate::audit;
use crate::commands::misc::{import_candidates, ImportResult};
use crate::commands::servers::session_for;
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::ssh::{self, SshPool};
use crate::ssh_config::Candidate;
use crate::inventory::{self, DiskEntry, Inventory, SiteHealth};
use crate::tools::{self, BackupBadge, CheckItem, ExportFile, ImportSummary};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkResult {
    pub server_id: String,
    pub name: String,
    pub ok: bool,
    pub code: Option<u32>,
    pub stdout: String,
    pub stderr: String,
    pub error: Option<String>,
    pub ms: u128,
}

const OUTPUT_LIMIT: usize = 64 * 1024;

fn clip(mut s: String) -> String {
    if s.len() > OUTPUT_LIMIT {
        let mut cut = OUTPUT_LIMIT;
        while !s.is_char_boundary(cut) {
            cut -= 1;
        }
        s.truncate(cut);
        s.push_str("\n… вывод обрезан");
    }
    s
}

/// Выполнить одну команду на нескольких серверах одновременно. Сама команда в журнал не пишется.
#[tauri::command]
pub async fn bulk_exec(
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    server_ids: Vec<String>,
    command: String,
    timeout_sec: Option<u64>,
) -> AppResult<Vec<BulkResult>> {
    if command.trim().is_empty() {
        return Err(AppError::Invalid("Введите команду".into()));
    }
    if server_ids.is_empty() {
        return Err(AppError::Invalid("Выберите хотя бы один сервер".into()));
    }
    if server_ids.len() > 50 {
        return Err(AppError::Invalid("За один раз можно выбрать не больше 50 серверов".into()));
    }
    let timeout = Duration::from_secs(timeout_sec.unwrap_or(60).clamp(5, 600));
    let db_ref: &Db = &db;
    let pool_ref: &SshPool = &pool;
    let cmd = command.as_str();
    let jobs = server_ids.iter().map(|id| async move {
        let name = db_ref.with(|c| Ok(crate::servers::get(c, id)?.name)).unwrap_or_else(|_| id.clone());
        let started = Instant::now();
        let run = async {
            let session = session_for(db_ref, pool_ref, id).await?;
            ssh::exec(&session, cmd, timeout).await
        };
        let ms = |s: Instant| s.elapsed().as_millis();
        match run.await {
            Ok(o) => BulkResult {
                server_id: id.clone(),
                name,
                ok: o.code.unwrap_or(0) == 0,
                code: o.code,
                stdout: clip(o.stdout),
                stderr: clip(o.stderr),
                error: None,
                ms: ms(started),
            },
            Err(e) => BulkResult {
                server_id: id.clone(),
                name,
                ok: false,
                code: None,
                stdout: String::new(),
                stderr: String::new(),
                error: Some(e.to_string()),
                ms: ms(started),
            },
        }
    });
    let results = futures::future::join_all(jobs).await;
    let failed = results.iter().filter(|r| !r.ok).count();
    let target = format!("{} серв., ошибок {}", results.len(), failed);
    let _ = db.with(|c| audit::log(c, None, "bulk.exec", Some(&target), if failed == 0 { "ok" } else { "error" }, None));
    Ok(results)
}

#[tauri::command]
pub async fn security_check(db: State<'_, Db>, pool: State<'_, SshPool>, id: String) -> AppResult<Vec<CheckItem>> {
    let session = session_for(&db, &pool, &id).await?;
    let out = ssh::exec(&session, tools::SECURITY_SCRIPT, Duration::from_secs(20)).await?;
    let _ = db.with(|c| audit::log(c, Some(&id), "security.check", None, "ok", None));
    Ok(tools::evaluate_security(&out.stdout))
}

#[tauri::command]
pub fn data_export(db: State<'_, Db>) -> AppResult<String> {
    let file = db.with(|c| tools::export(c))?;
    let _ = db.with(|c| audit::log(c, None, "data.export", None, "ok", None));
    serde_json::to_string_pretty(&file).map_err(|e| AppError::Internal(e.to_string()))
}

#[tauri::command]
pub fn data_import(db: State<'_, Db>, json: String) -> AppResult<ImportSummary> {
    let file: ExportFile = serde_json::from_str(&json)
        .map_err(|_| AppError::Invalid("Файл не похож на экспорт TroveVPS: не удалось прочитать JSON".into()))?;
    let sum = db.with(|c| tools::import(c, &file))?;
    let _ = db.with(|c| audit::log(c, None, "data.import", Some(&format!("{} серв.", sum.servers)), "ok", None));
    Ok(sum)
}

/// Сессии PuTTY из реестра Windows. На других системах их нет.
#[tauri::command]
pub fn putty_scan() -> AppResult<Vec<Candidate>> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let out = std::process::Command::new("reg")
            .args(["query", r"HKCU\Software\SimonTatham\PuTTY\Sessions", "/s"])
            .creation_flags(0x0800_0000)
            .output()
            .map_err(|e| AppError::Internal(format!("Не удалось прочитать реестр: {e}")))?;
        if !out.status.success() {
            return Err(AppError::NotFound("сохранённые сессии PuTTY не найдены".into()));
        }
        Ok(tools::parse_putty(&String::from_utf8_lossy(&out.stdout)))
    }
    #[cfg(not(windows))]
    {
        Err(AppError::NotFound("сессии PuTTY есть только в Windows".into()))
    }
}

#[tauri::command]
pub fn putty_import(db: State<'_, Db>, aliases: Vec<String>) -> AppResult<ImportResult> {
    let all = putty_scan()?;
    import_candidates(&db, all.into_iter().filter(|c| aliases.contains(&c.alias)).collect())
}

#[tauri::command]
pub fn backup_badges(db: State<'_, Db>) -> AppResult<Vec<BackupBadge>> {
    db.with(|c| tools::backup_badges(c))
}

/// Размеры вложенных папок (на один уровень) для разбора, что занимает место.
#[tauri::command]
pub async fn disk_usage(db: State<'_, Db>, pool: State<'_, SshPool>, id: String, path: String) -> AppResult<Vec<DiskEntry>> {
    inventory::check_path(&path)?;
    let session = session_for(&db, &pool, &id).await?;
    let out = ssh::exec(&session, &inventory::disk_script(&path), Duration::from_secs(90)).await?;
    Ok(inventory::parse_du(&out.stdout))
}

/// Что размещено на сервере: сайты, боты, контейнеры, службы, проекты и порты.
#[tauri::command]
pub async fn inventory_scan(db: State<'_, Db>, pool: State<'_, SshPool>, id: String) -> AppResult<Inventory> {
    let session = session_for(&db, &pool, &id).await?;
    let out = ssh::exec(&session, inventory::INVENTORY_SCRIPT, Duration::from_secs(90)).await?;
    let _ = db.with(|c| audit::log(c, Some(&id), "inventory.scan", None, "ok", None));
    Ok(inventory::parse_inventory(&out.stdout))
}

/// Перезапуск, остановка или запуск службы (systemd, pm2) или контейнера Docker.
#[tauri::command]
pub async fn service_action(db: State<'_, Db>, pool: State<'_, SshPool>, id: String, kind: String, name: String, action: String) -> AppResult<String> {
    let cmd = inventory::service_cmd(&kind, &name, &action)?;
    let session = session_for(&db, &pool, &id).await?;
    let out = ssh::exec(&session, &cmd, Duration::from_secs(60)).await?;
    let _ = db.with(|c| audit::log(c, Some(&id), &format!("service.{action}"), Some(&format!("{kind}:{name}")), "ok", None));
    Ok(format!("{}{}", out.stdout, out.stderr).trim().to_string())
}

/// Последние строки журнала службы или контейнера.
#[tauri::command]
pub async fn service_logs(db: State<'_, Db>, pool: State<'_, SshPool>, id: String, kind: String, name: String, lines: Option<u32>) -> AppResult<String> {
    let cmd = inventory::logs_cmd(&kind, &name, lines.unwrap_or(100))?;
    let session = session_for(&db, &pool, &id).await?;
    let out = ssh::exec(&session, &cmd, Duration::from_secs(30)).await?;
    Ok(format!("{}{}", out.stdout, out.stderr).trim().to_string())
}

/// Отвечают ли сайты и когда кончаются их сертификаты.
#[tauri::command]
pub async fn site_health(db: State<'_, Db>, pool: State<'_, SshPool>, id: String, domains: Vec<String>) -> AppResult<Vec<SiteHealth>> {
    let session = session_for(&db, &pool, &id).await?;
    let out = ssh::exec(&session, &inventory::health_script(&domains), Duration::from_secs(90)).await?;
    Ok(inventory::parse_health(&out.stdout))
}

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::State;

use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::servers::{self, Server, ServerInput};
use crate::ssh::{self, HostKeyInfo, Session, SshPool};
use crate::audit;

#[tauri::command]
pub fn servers_list(db: State<'_, Db>) -> AppResult<Vec<Server>> {
    db.with(|c| servers::list(c))
}

#[tauri::command]
pub async fn servers_save(db: State<'_, Db>, pool: State<'_, SshPool>, input: ServerInput) -> AppResult<Server> {
    let saved = db.with(|c| servers::save(c, input))?;
    pool.evict(&saved.id).await; // настройки могли измениться
    Ok(saved)
}

#[tauri::command]
pub async fn servers_delete(db: State<'_, Db>, pool: State<'_, SshPool>, id: String) -> AppResult<()> {
    db.with(|c| servers::delete(c, &id))?;
    pool.evict(&id).await;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyStatus {
    pub key_type: String,
    pub fingerprint: String,
    /// "new": ключа ещё нет, "trusted": совпал, "changed": отличается от сохранённого
    pub status: &'static str,
    pub pinned: Option<HostKeyInfo>,
}

/// Узнать ключ хоста без отправки логина и пароля.
#[tauri::command]
pub async fn hostkey_probe(db: State<'_, Db>, pool: State<'_, SshPool>, id: String) -> AppResult<HostKeyStatus> {
    let server = db.with(|c| servers::get(c, &id))?;
    let seen = match &server.jump_server_id {
        Some(j) => {
            let jump = session_for(&db, &pool, j).await?;
            ssh::probe_host_key(&server.host, server.port, Some(&jump)).await?
        }
        None => ssh::probe_host_key(&server.host, server.port, None).await?,
    };
    let status = match &server.host_key {
        None => "new",
        Some(p) if p.fingerprint == seen.fingerprint => "trusted",
        Some(_) => "changed",
    };
    Ok(HostKeyStatus {
        key_type: seen.key_type,
        fingerprint: seen.fingerprint,
        status,
        pinned: server.host_key,
    })
}

/// Пользователь подтвердил отпечаток в диалоге.
#[tauri::command]
pub async fn hostkey_trust(db: State<'_, Db>, pool: State<'_, SshPool>, id: String, key: HostKeyInfoInput) -> AppResult<()> {
    let info = HostKeyInfo { key_type: key.key_type, fingerprint: key.fingerprint };
    db.with(|c| servers::trust_host_key(c, &id, &info))?;
    pool.evict(&id).await;
    Ok(())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyInfoInput {
    pub key_type: String,
    pub fingerprint: String,
}

/// Общее подключение к серверу из пула. Требует доверенный ключ хоста.
/// Если задан промежуточный сервер (jump host), соединение идёт через него.
pub fn session_for<'a>(
    db: &'a Db,
    pool: &'a SshPool,
    id: &'a str,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = AppResult<Arc<Session>>> + Send + 'a>> {
    Box::pin(async move {
        if let Some(s) = pool.cached(id).await {
            return Ok(s);
        }
        let (target, pin) = db.with(|c| servers::load_target(c, id))?;
        let jump_id = db.with(|c| Ok(servers::get(c, id)?.jump_server_id))?;
        let pin = pin.ok_or_else(|| {
            AppError::Ssh("Ключ сервера ещё не подтверждён. Сначала проверьте и подтвердите отпечаток.".into())
        })?;
        let jump = match jump_id {
            Some(j) => Some(session_for(db, pool, &j).await?),
            None => None,
        };
        let result = ssh::connect(&target, pin, jump.as_deref()).await;
        match &result {
            Ok(_) => {
                let _ = db.with(|c| servers::touch_seen(c, id));
            }
            Err(e) => {
                let _ = db.with(|c| audit::log(c, Some(id), "ssh.connect", Some(&target.host), "error", Some(&e.to_string())));
            }
        }
        Ok(pool.insert(id, result?).await)
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    pub name: String,
    pub available: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerTest {
    pub system: String,
    pub latency_ms: u128,
    pub tools: Vec<ToolStatus>,
}

const TOOLS_SCRIPT: &str = "sh -c 'uname -sr; for t in zstd gzip tar git restic pg_dump mysqldump tmux systemctl rsync; do if command -v $t >/dev/null 2>&1; then echo \"+$t\"; else echo \"-$t\"; fi; done'";

#[tauri::command]
pub async fn servers_test(db: State<'_, Db>, pool: State<'_, SshPool>, id: String) -> AppResult<ServerTest> {
    let started = Instant::now();
    let session = session_for(&db, &pool, &id).await?;
    let latency_ms = started.elapsed().as_millis();
    let out = ssh::exec(&session, TOOLS_SCRIPT, Duration::from_secs(15)).await?;
    let mut lines = out.stdout.lines();
    let system = lines.next().unwrap_or("").trim().to_string();
    let tools = lines
        .filter_map(|l| {
            let (flag, name) = l.split_at_checked(1)?;
            Some(ToolStatus { name: name.trim().to_string(), available: flag == "+" })
        })
        .collect();
    let _ = db.with(|c| audit::log(c, Some(&id), "server.test", None, "ok", None));
    Ok(ServerTest { system, latency_ms, tools })
}

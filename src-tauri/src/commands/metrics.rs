use std::time::Duration;

use tauri::State;

use crate::commands::servers::session_for;
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::metrics::{self, Metrics};
use crate::ssh::{self, SshPool};

#[tauri::command]
pub async fn metrics_get(db: State<'_, Db>, pool: State<'_, SshPool>, server_id: String) -> AppResult<Metrics> {
    let ssh = session_for(&db, &pool, &server_id).await?;
    let out = ssh::exec(&ssh, metrics::COMMAND, Duration::from_secs(20)).await?;
    if !out.stdout.contains("##LOAD") {
        return Err(AppError::Ssh("Сервер не похож на Linux: метрики прочитать не удалось.".into()));
    }
    Ok(metrics::parse(&out.stdout))
}

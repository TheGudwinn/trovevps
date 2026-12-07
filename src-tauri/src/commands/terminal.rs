use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::State;

use crate::audit;
use crate::commands::servers::session_for;
use crate::db::Db;
use crate::error::AppResult;
use crate::ssh::SshPool;
use crate::terminal::{TermEvent, Terminals};

#[tauri::command]
pub async fn terminal_open(
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    terms: State<'_, Arc<Terminals>>,
    server_id: String,
    cols: u32,
    rows: u32,
    tmux: bool,
    on_event: Channel<TermEvent>,
) -> AppResult<String> {
    let session = session_for(&db, &pool, &server_id).await?;
    let id = terms.inner().open(&session, cols, rows, tmux, move |e| on_event.send(e).is_ok()).await?;
    let _ = db.with(|c| audit::log(c, Some(&server_id), "terminal.open", None, "ok", None));
    Ok(id)
}

#[tauri::command]
pub async fn terminal_write(terms: State<'_, Arc<Terminals>>, session_id: String, data: String) -> AppResult<()> {
    terms.write(&session_id, data.into_bytes()).await
}

#[tauri::command]
pub async fn terminal_resize(terms: State<'_, Arc<Terminals>>, session_id: String, cols: u32, rows: u32) -> AppResult<()> {
    terms.resize(&session_id, cols, rows).await
}

#[tauri::command]
pub async fn terminal_close(terms: State<'_, Arc<Terminals>>, session_id: String) -> AppResult<()> {
    terms.close(&session_id).await
}

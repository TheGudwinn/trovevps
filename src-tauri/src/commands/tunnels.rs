use std::sync::Arc;

use tauri::State;

use crate::audit;
use crate::commands::servers::session_for;
use crate::db::Db;
use crate::error::AppResult;
use crate::ssh::SshPool;
use crate::tunnels::{TunnelStatus, Tunnels};

#[tauri::command]
pub async fn tunnel_start(
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    tunnels: State<'_, Arc<Tunnels>>,
    id: String,
    server_id: String,
    local_port: u16,
    remote_host: String,
    remote_port: u16,
) -> AppResult<()> {
    crate::tunnels::validate(local_port, &remote_host, remote_port)?;
    let session = session_for(&db, &pool, &server_id).await?;
    let target = format!("127.0.0.1:{local_port} -> {remote_host}:{remote_port}");
    let res = tunnels.start(&id, session, local_port, remote_host, remote_port).await;
    let _ = db.with(|c| {
        audit::log(c, Some(&server_id), "tunnel.start", Some(&target), if res.is_ok() { "ok" } else { "error" }, res.as_ref().err().map(|e| e.to_string()).as_deref())
    });
    res
}

#[tauri::command]
pub async fn tunnel_start_socks(
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    tunnels: State<'_, Arc<Tunnels>>,
    id: String,
    server_id: String,
    local_port: u16,
) -> AppResult<()> {
    let session = session_for(&db, &pool, &server_id).await?;
    let target = format!("SOCKS5 127.0.0.1:{local_port}");
    let res = tunnels.start_socks(&id, session, local_port).await;
    let _ = db.with(|c| {
        audit::log(c, Some(&server_id), "tunnel.start", Some(&target), if res.is_ok() { "ok" } else { "error" }, res.as_ref().err().map(|e| e.to_string()).as_deref())
    });
    res
}

#[tauri::command]
pub async fn tunnel_start_reverse(
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    tunnels: State<'_, Arc<Tunnels>>,
    id: String,
    server_id: String,
    remote_port: u16,
    local_host: String,
    local_port: u16,
) -> AppResult<()> {
    crate::tunnels::validate(local_port, &local_host, remote_port)?;
    let session = session_for(&db, &pool, &server_id).await?;
    let target = format!("server 127.0.0.1:{remote_port} -> {local_host}:{local_port}");
    let res = tunnels.start_reverse(&id, session, remote_port, local_host, local_port).await;
    let _ = db.with(|c| {
        audit::log(c, Some(&server_id), "tunnel.start", Some(&target), if res.is_ok() { "ok" } else { "error" }, res.as_ref().err().map(|e| e.to_string()).as_deref())
    });
    res
}

#[tauri::command]
pub async fn tunnel_stop(tunnels: State<'_, Arc<Tunnels>>, id: String) -> AppResult<()> {
    tunnels.stop(&id).await;
    Ok(())
}

#[tauri::command]
pub async fn tunnel_list(tunnels: State<'_, Arc<Tunnels>>) -> AppResult<Vec<TunnelStatus>> {
    Ok(tunnels.list().await)
}

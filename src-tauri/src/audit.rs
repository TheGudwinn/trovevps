//! Локальный аудит-лог: что и где делало приложение. Без секретов.

use rusqlite::{params, Connection};

use crate::error::AppResult;

pub fn log(
    conn: &Connection,
    server_id: Option<&str>,
    action: &str,
    target: Option<&str>,
    result: &str,
    error: Option<&str>,
) -> AppResult<()> {
    conn.execute(
        "INSERT INTO audit_log(id, server_id, action, target, result, error)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![uuid::Uuid::new_v4().to_string(), server_id, action, target, result, error],
    )?;
    Ok(())
}

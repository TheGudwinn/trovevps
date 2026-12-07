use std::path::Path;
use std::sync::Mutex;

use rusqlite::Connection;

use crate::error::{AppError, AppResult};

/// Миграции применяются по порядку; номер версии хранится в `PRAGMA user_version`.
/// Новая миграция = новая строка в конце списка, старые не редактируем.
const MIGRATIONS: &[(&str, &str)] = &[("0001_init", include_str!("../migrations/0001_init.sql"))];

/// Общее соединение с локальной SQLite.
pub struct Db(pub Mutex<Connection>);

impl Db {
    pub fn with<T>(&self, f: impl FnOnce(&Connection) -> AppResult<T>) -> AppResult<T> {
        let guard = self
            .0
            .lock()
            .map_err(|_| AppError::Internal("Локальная база недоступна (внутренняя ошибка)".into()))?;
        f(&guard)
    }
}

pub fn open(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    prepare(conn)
}

#[cfg(test)]
pub fn open_in_memory() -> AppResult<Connection> {
    prepare(Connection::open_in_memory()?)
}

fn prepare(mut conn: Connection) -> AppResult<Connection> {
    conn.pragma_update(None, "foreign_keys", true)?;
    migrate(&mut conn)?;
    Ok(conn)
}

pub fn schema_version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.pragma_query_value(None, "user_version", |r| r.get(0))?)
}

fn migrate(conn: &mut Connection) -> AppResult<()> {
    let current = schema_version(conn)?;
    for (i, (name, sql)) in MIGRATIONS.iter().enumerate() {
        let version = i as i64 + 1;
        if version <= current {
            continue;
        }
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", version)?;
        tx.commit()?;
        tracing::info!("применена миграция {name}");
    }
    Ok(())
}

pub fn setting_get(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    let mut stmt = conn.prepare("SELECT value FROM settings WHERE key = ?1")?;
    let mut rows = stmt.query([key])?;
    Ok(match rows.next()? {
        Some(row) => Some(row.get(0)?),
        None => None,
    })
}

pub fn setting_set(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO settings(key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [key, value],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_apply_and_are_idempotent() {
        let mut conn = open_in_memory().unwrap();
        assert_eq!(schema_version(&conn).unwrap(), MIGRATIONS.len() as i64);
        migrate(&mut conn).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), MIGRATIONS.len() as i64);
    }

    #[test]
    fn settings_roundtrip() {
        let conn = open_in_memory().unwrap();
        assert_eq!(setting_get(&conn, "accent").unwrap(), None);
        setting_set(&conn, "accent", "#6ea8fe").unwrap();
        setting_set(&conn, "accent", "#ffb86c").unwrap();
        assert_eq!(setting_get(&conn, "accent").unwrap().as_deref(), Some("#ffb86c"));
    }

    #[test]
    fn deleting_server_cascades_to_bookmarks() {
        let conn = open_in_memory().unwrap();
        conn.execute(
            "INSERT INTO servers(id,name,host,username,auth_type) VALUES ('s1','a','h','u','agent')",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO bookmarks(id,server_id,path,title) VALUES ('b1','s1','/','root')", [])
            .unwrap();
        conn.execute("DELETE FROM servers WHERE id='s1'", []).unwrap();
        let n: i64 = conn.query_row("SELECT count(*) FROM bookmarks", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 0);
    }
}

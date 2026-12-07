//! Сниппеты: библиотека команд для вставки в терминал.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: String,
    pub title: String,
    pub command: String,
    pub server_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnippetInput {
    pub id: Option<String>,
    pub title: String,
    pub command: String,
    pub server_id: Option<String>,
}

fn row(r: &rusqlite::Row) -> rusqlite::Result<Snippet> {
    Ok(Snippet { id: r.get(0)?, title: r.get(1)?, command: r.get(2)?, server_id: r.get(3)? })
}

/// Сниппеты для сервера: общие и привязанные к нему.
pub fn list(conn: &Connection, server_id: Option<&str>) -> AppResult<Vec<Snippet>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, command, server_id FROM snippets
         WHERE server_id IS NULL OR server_id = ?1
         ORDER BY title COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([server_id], row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn save(conn: &Connection, input: SnippetInput) -> AppResult<Snippet> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(AppError::Invalid("Укажите название сниппета".into()));
    }
    if input.command.trim().is_empty() {
        return Err(AppError::Invalid("Команда не может быть пустой".into()));
    }
    let id = match input.id {
        Some(id) => {
            let n = conn.execute(
                "UPDATE snippets SET title=?2, command=?3, server_id=?4,
                 updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1",
                params![id, title, input.command, input.server_id],
            )?;
            if n == 0 {
                return Err(AppError::NotFound("сниппет".into()));
            }
            id
        }
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO snippets(id, title, command, server_id) VALUES (?1,?2,?3,?4)",
                params![id, title, input.command, input.server_id],
            )?;
            id
        }
    };
    conn.query_row("SELECT id, title, command, server_id FROM snippets WHERE id=?1", [&id], row)
        .optional()?
        .ok_or_else(|| AppError::NotFound("сниппет".into()))
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM snippets WHERE id = ?1", [id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    #[test]
    fn crud_and_scope() {
        let conn = db::open_in_memory().unwrap();
        conn.execute("INSERT INTO servers(id,name,host,username,auth_type) VALUES ('s1','a','h','u','agent')", []).unwrap();
        let general = save(&conn, SnippetInput { id: None, title: "Диск".into(), command: "df -h".into(), server_id: None }).unwrap();
        save(&conn, SnippetInput { id: None, title: "Логи".into(), command: "journalctl -u nginx -n 100".into(), server_id: Some("s1".into()) }).unwrap();
        assert_eq!(list(&conn, Some("s1")).unwrap().len(), 2);
        assert_eq!(list(&conn, None).unwrap().len(), 1);

        let upd = save(&conn, SnippetInput { id: Some(general.id.clone()), title: "Диск".into(), command: "df -hT".into(), server_id: None }).unwrap();
        assert_eq!(upd.command, "df -hT");
        delete(&conn, &general.id).unwrap();
        assert_eq!(list(&conn, Some("s1")).unwrap().len(), 1);
        assert!(save(&conn, SnippetInput { id: None, title: " ".into(), command: "x".into(), server_id: None }).is_err());
    }
}

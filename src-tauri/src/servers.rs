//! Серверы: хранение в SQLite, секреты в системном хранилище.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::ssh::{Auth, HostKeyInfo, Target};
use crate::{audit, secrets};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    pub id: String,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: String,
    pub color: Option<String>,
    pub tags: Vec<String>,
    pub jump_server_id: Option<String>,
    pub last_seen: Option<String>,
    pub has_secret: bool,
    pub host_key: Option<HostKeyInfo>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInput {
    pub id: Option<String>,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: String,
    pub password: Option<String>,
    pub private_key: Option<String>,
    pub passphrase: Option<String>,
    pub color: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub jump_server_id: Option<String>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct SecretPayload {
    password: Option<String>,
    private_key: Option<String>,
    passphrase: Option<String>,
}

fn validate(input: &ServerInput) -> AppResult<()> {
    let bad = |m: &str| Err(AppError::Invalid(m.to_string()));
    if input.name.trim().is_empty() {
        return bad("Укажите название сервера");
    }
    let host = input.host.trim();
    if host.is_empty() || host.chars().any(|c| c.is_whitespace() || c == '/' || c == '@') {
        return bad("Адрес сервера указан неверно: нужен IP или доменное имя без пробелов");
    }
    if input.port == 0 {
        return bad("Порт должен быть от 1 до 65535");
    }
    if input.username.trim().is_empty() {
        return bad("Укажите пользователя");
    }
    if !matches!(input.auth_type.as_str(), "key" | "password" | "agent") {
        return bad("Неизвестный способ входа");
    }
    if let Some(c) = &input.color {
        let ok = c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|x| x.is_ascii_hexdigit());
        if !ok {
            return bad("Цвет должен быть в формате #rrggbb");
        }
    }
    Ok(())
}

/// Цепочка не должна замыкаться и не должна ссылаться на сам сервер.
fn check_jump(conn: &Connection, id: Option<&str>, jump: Option<&str>) -> AppResult<()> {
    let Some(mut cur) = jump.map(str::to_string) else { return Ok(()) };
    let mut hops = 0;
    loop {
        if Some(cur.as_str()) == id {
            return Err(AppError::Invalid("Цепочка промежуточных серверов замыкается на сам сервер".into()));
        }
        let next: Option<Option<String>> = conn
            .query_row("SELECT jump_server_id FROM servers WHERE id = ?1", [&cur], |r| r.get(0))
            .optional()?;
        match next {
            None => return Err(AppError::NotFound("промежуточный сервер".into())),
            Some(None) => return Ok(()),
            Some(Some(n)) => cur = n,
        }
        hops += 1;
        if hops > 5 {
            return Err(AppError::Invalid("Слишком длинная цепочка промежуточных серверов".into()));
        }
    }
}

fn row_to_server(conn: &Connection, row: &rusqlite::Row) -> rusqlite::Result<Server> {
    let id: String = row.get("id")?;
    let tags: String = row.get("tags")?;
    let secret_ref: Option<String> = row.get("secret_ref")?;
    let host_key = conn
        .query_row(
            "SELECT key_type, fingerprint FROM known_hosts WHERE server_id = ?1 ORDER BY first_seen LIMIT 1",
            [&id],
            |r| Ok(HostKeyInfo { key_type: r.get(0)?, fingerprint: r.get(1)? }),
        )
        .optional()?;
    Ok(Server {
        id,
        name: row.get("name")?,
        host: row.get("host")?,
        port: row.get::<_, i64>("port")? as u16,
        username: row.get("username")?,
        auth_type: row.get("auth_type")?,
        color: row.get("color")?,
        tags: serde_json::from_str(&tags).unwrap_or_default(),
        jump_server_id: row.get("jump_server_id")?,
        last_seen: row.get("last_seen")?,
        has_secret: secret_ref.is_some(),
        host_key,
    })
}

pub fn list(conn: &Connection) -> AppResult<Vec<Server>> {
    let mut stmt = conn.prepare("SELECT * FROM servers ORDER BY name COLLATE NOCASE")?;
    let rows = stmt.query_map([], |r| row_to_server(conn, r))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<Server> {
    conn.query_row("SELECT * FROM servers WHERE id = ?1", [id], |r| row_to_server(conn, r))
        .optional()?
        .ok_or_else(|| AppError::NotFound("сервер".into()))
}

pub fn save(conn: &Connection, input: ServerInput) -> AppResult<Server> {
    validate(&input)?;
    check_jump(conn, input.id.as_deref(), input.jump_server_id.as_deref())?;
    let tags = serde_json::to_string(&input.tags).map_err(|e| AppError::Internal(e.to_string()))?;
    let new_secret = SecretPayload {
        password: input.password.filter(|s| !s.is_empty()),
        private_key: input.private_key.filter(|s| !s.trim().is_empty()),
        passphrase: input.passphrase.filter(|s| !s.is_empty()),
    };
    let has_new_secret = new_secret.password.is_some() || new_secret.private_key.is_some();
    let host = input.host.trim().to_string();

    let existing_ref: Option<String> = match &input.id {
        Some(id) => conn
            .query_row("SELECT secret_ref FROM servers WHERE id = ?1", [id], |r| r.get(0))
            .optional()?
            .ok_or_else(|| AppError::NotFound("сервер".into()))?,
        None => None,
    };

    let secret_ref = if input.auth_type == "agent" {
        if let Some(r) = &existing_ref {
            secrets::delete(r)?;
        }
        None
    } else if has_new_secret {
        let r = existing_ref.unwrap_or_else(|| secrets::new_ref("server"));
        let json = serde_json::to_string(&new_secret).map_err(|e| AppError::Internal(e.to_string()))?;
        secrets::put(&r, &json)?;
        Some(r)
    } else {
        existing_ref
    };
    if input.id.is_none() && secret_ref.is_none() && input.auth_type != "agent" {
        return Err(AppError::Invalid(match input.auth_type.as_str() {
            "key" => "Вставьте приватный ключ".into(),
            _ => "Укажите пароль".into(),
        }));
    }

    let id = match input.id {
        Some(id) => {
            // Смена адреса или порта делает сохранённый ключ хоста недействительным.
            let old: (String, i64) = conn.query_row(
                "SELECT host, port FROM servers WHERE id = ?1",
                [&id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if old.0 != host || old.1 != input.port as i64 {
                conn.execute("DELETE FROM known_hosts WHERE server_id = ?1", [&id])?;
            }
            conn.execute(
                "UPDATE servers SET name=?2, host=?3, port=?4, username=?5, auth_type=?6,
                 secret_ref=?7, color=?8, tags=?9, jump_server_id=?10, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
                 WHERE id=?1",
                params![id, input.name.trim(), host, input.port, input.username.trim(), input.auth_type, secret_ref, input.color, tags, input.jump_server_id],
            )?;
            audit::log(conn, Some(&id), "server.update", Some(&host), "ok", None)?;
            id
        }
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO servers(id, name, host, port, username, auth_type, secret_ref, color, tags, jump_server_id)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
                params![id, input.name.trim(), host, input.port, input.username.trim(), input.auth_type, secret_ref, input.color, tags, input.jump_server_id],
            )?;
            audit::log(conn, Some(&id), "server.create", Some(&host), "ok", None)?;
            id
        }
    };
    get(conn, &id)
}

/// Сервер без сохранённого секрета (импорт из файла или PuTTY): пароль или ключ вводятся позже.
pub fn insert_stub(
    conn: &Connection,
    name: &str,
    host: &str,
    port: u16,
    username: &str,
    auth_type: &str,
    color: Option<&str>,
    tags: &[String],
) -> AppResult<String> {
    let input = ServerInput {
        id: None,
        name: name.to_string(),
        host: host.to_string(),
        port,
        username: if username.trim().is_empty() { "root".into() } else { username.to_string() },
        auth_type: auth_type.to_string(),
        password: None,
        private_key: None,
        passphrase: None,
        color: color.map(str::to_string),
        tags: tags.to_vec(),
        jump_server_id: None,
    };
    validate(&input)?;
    let id = uuid::Uuid::new_v4().to_string();
    let tags_json = serde_json::to_string(tags).map_err(|e| AppError::Internal(e.to_string()))?;
    conn.execute(
        "INSERT INTO servers(id, name, host, port, username, auth_type, color, tags) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
        params![id, input.name.trim(), host.trim(), port, input.username.trim(), auth_type, color, tags_json],
    )?;
    audit::log(conn, Some(&id), "server.import", Some(host), "ok", None)?;
    Ok(id)
}

/// Назначить промежуточный сервер по именам. Ничего не делает, если имя не нашлось или цепочка замкнётся.
pub fn link_jump_by_name(conn: &Connection, name: &str, jump_name: &str) -> AppResult<()> {
    let find = |n: &str| -> AppResult<Option<String>> {
        Ok(conn.query_row("SELECT id FROM servers WHERE name = ?1 COLLATE NOCASE LIMIT 1", [n], |r| r.get(0)).optional()?)
    };
    let (Some(id), Some(jump)) = (find(name)?, find(jump_name)?) else { return Ok(()) };
    check_jump(conn, Some(&id), Some(&jump))?;
    conn.execute("UPDATE servers SET jump_server_id = ?2 WHERE id = ?1", params![id, jump])?;
    Ok(())
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    let secret_ref: Option<String> = conn
        .query_row("SELECT secret_ref FROM servers WHERE id = ?1", [id], |r| r.get(0))
        .optional()?
        .flatten();
    if let Some(r) = secret_ref {
        secrets::delete(&r)?;
    }
    let host: Option<String> = conn
        .query_row("SELECT host FROM servers WHERE id = ?1", [id], |r| r.get(0))
        .optional()?;
    conn.execute("DELETE FROM servers WHERE id = ?1", [id])?;
    audit::log(conn, Some(id), "server.delete", host.as_deref(), "ok", None)?;
    Ok(())
}

pub fn trust_host_key(conn: &Connection, server_id: &str, key: &HostKeyInfo) -> AppResult<()> {
    get(conn, server_id)?;
    conn.execute("DELETE FROM known_hosts WHERE server_id = ?1", [server_id])?;
    conn.execute(
        "INSERT INTO known_hosts(id, server_id, key_type, fingerprint) VALUES (?1, ?2, ?3, ?4)",
        params![uuid::Uuid::new_v4().to_string(), server_id, key.key_type, key.fingerprint],
    )?;
    audit::log(conn, Some(server_id), "hostkey.trust", Some(&key.fingerprint), "ok", None)?;
    Ok(())
}

pub fn touch_seen(conn: &Connection, server_id: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE servers SET last_seen = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?1",
        [server_id],
    )?;
    Ok(())
}

/// Всё необходимое для подключения: цель и сохранённый ключ хоста.
pub fn load_target(conn: &Connection, id: &str) -> AppResult<(Target, Option<HostKeyInfo>)> {
    let server = get(conn, id)?;
    let secret_ref: Option<String> = conn.query_row(
        "SELECT secret_ref FROM servers WHERE id = ?1",
        [id],
        |r| r.get(0),
    )?;
    let auth = match server.auth_type.as_str() {
        "password" | "key" => {
            let r = secret_ref.ok_or_else(|| AppError::Invalid("Для сервера не сохранён пароль или ключ".into()))?;
            let json = secrets::get(&r)?.ok_or_else(|| {
                AppError::Secret("секрет не найден в хранилище Windows, введите пароль или ключ заново".into())
            })?;
            let p: SecretPayload = serde_json::from_str(&json).map_err(|e| AppError::Secret(e.to_string()))?;
            if server.auth_type == "password" {
                Auth::Password(p.password.ok_or_else(|| AppError::Invalid("Пароль не задан".into()))?)
            } else {
                Auth::Key {
                    pem: p.private_key.ok_or_else(|| AppError::Invalid("Ключ не задан".into()))?,
                    passphrase: p.passphrase,
                }
            }
        }
        _ => {
            return Err(AppError::Invalid(
                "Вход через SSH-агент пока не поддерживается: выберите пароль или ключ".into(),
            ))
        }
    };
    Ok((
        Target { host: server.host, port: server.port, user: server.username, auth },
        server.host_key,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn input(name: &str) -> ServerInput {
        ServerInput {
            id: None,
            name: name.into(),
            host: "example.com".into(),
            port: 22,
            username: "root".into(),
            auth_type: "agent".into(),
            password: None,
            private_key: None,
            passphrase: None,
            color: Some("#6ea8fe".into()),
            tags: vec!["prod".into()],
            jump_server_id: None,
        }
    }

    #[test]
    fn create_list_update_delete() {
        let conn = db::open_in_memory().unwrap();
        let s = save(&conn, input("Мой VPS")).unwrap();
        assert_eq!(list(&conn).unwrap().len(), 1);
        assert_eq!(s.tags, vec!["prod"]);

        let mut upd = input("Переименован");
        upd.id = Some(s.id.clone());
        assert_eq!(save(&conn, upd).unwrap().name, "Переименован");

        delete(&conn, &s.id).unwrap();
        assert!(list(&conn).unwrap().is_empty());
    }

    #[test]
    fn jump_chain_rejects_cycles() {
        let conn = db::open_in_memory().unwrap();
        let a = save(&conn, input("a")).unwrap();
        let mut b_in = input("b");
        b_in.jump_server_id = Some(a.id.clone());
        let b = save(&conn, b_in).unwrap();
        assert_eq!(b.jump_server_id.as_deref(), Some(a.id.as_str()));
        let mut a_in = input("a");
        a_in.id = Some(a.id.clone());
        a_in.jump_server_id = Some(b.id.clone());
        assert!(save(&conn, a_in).is_err(), "A -> B -> A запрещено");
        let mut self_in = input("a");
        self_in.id = Some(a.id.clone());
        self_in.jump_server_id = Some(a.id.clone());
        assert!(save(&conn, self_in).is_err());
    }

    #[test]
    fn rejects_bad_input() {
        let conn = db::open_in_memory().unwrap();
        let mut i = input("x");
        i.host = "bad host".into();
        assert!(save(&conn, i).is_err());
        let mut i = input("x");
        i.port = 0;
        assert!(save(&conn, i).is_err());
        let mut i = input("x");
        i.color = Some("red".into());
        assert!(save(&conn, i).is_err());
        let mut i = input("x");
        i.auth_type = "password".into();
        assert!(save(&conn, i).is_err(), "пароль обязателен для нового сервера");
    }

    #[test]
    fn changing_host_drops_pinned_key() {
        let conn = db::open_in_memory().unwrap();
        let s = save(&conn, input("a")).unwrap();
        trust_host_key(&conn, &s.id, &HostKeyInfo { key_type: "ssh-ed25519".into(), fingerprint: "SHA256:abc".into() }).unwrap();
        assert!(get(&conn, &s.id).unwrap().host_key.is_some());

        let mut same = input("a");
        same.id = Some(s.id.clone());
        save(&conn, same).unwrap();
        assert!(get(&conn, &s.id).unwrap().host_key.is_some(), "то же место, ключ остаётся");

        let mut moved = input("a");
        moved.id = Some(s.id.clone());
        moved.host = "other.example.com".into();
        save(&conn, moved).unwrap();
        assert!(get(&conn, &s.id).unwrap().host_key.is_none());
    }
}

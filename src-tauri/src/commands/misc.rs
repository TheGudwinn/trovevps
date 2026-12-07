use serde::Serialize;
use tauri::State;

use crate::audit;
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::servers::{self, Server, ServerInput};
use crate::ssh_config::{self, Candidate};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditRow {
    pub id: String,
    pub ts: String,
    pub server_name: Option<String>,
    pub action: String,
    pub target: Option<String>,
    pub result: String,
    pub error: Option<String>,
}

#[tauri::command]
pub fn audit_list(db: State<'_, Db>, limit: Option<u32>, only_errors: bool) -> AppResult<Vec<AuditRow>> {
    let limit = limit.unwrap_or(200).min(1000);
    db.with(|c| {
        let mut st = c.prepare(
            "SELECT a.id, a.ts, s.name, a.action, a.target, a.result, a.error
             FROM audit_log a LEFT JOIN servers s ON s.id = a.server_id
             WHERE (?1 = 0 OR a.result <> 'ok')
             ORDER BY a.ts DESC, a.rowid DESC LIMIT ?2",
        )?;
        let rows = st.query_map(rusqlite::params![only_errors as i64, limit], |r| {
            Ok(AuditRow { id: r.get(0)?, ts: r.get(1)?, server_name: r.get(2)?, action: r.get(3)?, target: r.get(4)?, result: r.get(5)?, error: r.get(6)? })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    })
}

fn config_path() -> std::path::PathBuf {
    std::path::PathBuf::from(crate::sftp::local_home()).join(".ssh").join("config")
}

#[tauri::command]
pub fn sshconfig_scan(db: State<'_, Db>) -> AppResult<Vec<Candidate>> {
    let text = std::fs::read_to_string(config_path())
        .map_err(|_| AppError::NotFound("файл ~/.ssh/config не найден или не читается".into()))?;
    let existing: Vec<Server> = db.with(|c| servers::list(c))?;
    Ok(ssh_config::parse(&text)
        .into_iter()
        .filter(|c| !existing.iter().any(|s| s.host == c.host && s.port == c.port && s.username == c.user))
        .collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub imported: u32,
    pub skipped: Vec<String>,
}

#[tauri::command]
pub fn sshconfig_import(db: State<'_, Db>, aliases: Vec<String>) -> AppResult<ImportResult> {
    let text = std::fs::read_to_string(config_path()).map_err(|_| AppError::NotFound("файл ~/.ssh/config не найден".into()))?;
    let list: Vec<Candidate> = ssh_config::parse(&text).into_iter().filter(|c| aliases.contains(&c.alias)).collect();
    import_candidates(&db, list)
}

/// Общий импорт кандидатов (ssh config и PuTTY). Если ключ не прочитать или он с паролем,
/// сервер всё равно добавляется, а секрет вводится позже в форме.
pub fn import_candidates(db: &Db, list: Vec<Candidate>) -> AppResult<ImportResult> {
    let home = crate::sftp::local_home();
    let mut res = ImportResult { imported: 0, skipped: vec![] };
    for c in &list {
        let user = if c.user.is_empty() { "root".to_string() } else { c.user.clone() };
        let key = c.identity_file.as_ref().and_then(|idf| {
            let k = std::fs::read_to_string(ssh_config::expand_home(idf, &home)).ok()?;
            let usable = k.contains("BEGIN") && !k.contains("ENCRYPTED") && !k.contains("Encryption: aes");
            usable.then_some(k)
        });
        let outcome = match key {
            Some(k) => {
                let input = ServerInput {
                    id: None,
                    name: c.alias.clone(),
                    host: c.host.clone(),
                    port: c.port,
                    username: user,
                    auth_type: "key".into(),
                    password: None,
                    private_key: Some(k),
                    passphrase: None,
                    color: None,
                    tags: vec![],
                    jump_server_id: None,
                };
                db.with(|conn| servers::save(conn, input)).map(|_| ())
            }
            None => {
                let kind = if c.identity_file.is_some() { "key" } else { "password" };
                let r = db.with(|conn| servers::insert_stub(conn, &c.alias, &c.host, c.port, &user, kind, None, &[]));
                if r.is_ok() {
                    res.skipped.push(format!(
                        "{}: добавлен без {}, откройте «Изменить» и введите {}",
                        c.alias,
                        if kind == "key" { "ключа" } else { "пароля" },
                        if kind == "key" { "ключ" } else { "пароль" }
                    ));
                }
                r.map(|_| ())
            }
        };
        match outcome {
            Ok(()) => {
                res.imported += 1;
                let _ = db.with(|conn| audit::log(conn, None, "server.import", Some(&c.alias), "ok", None));
            }
            Err(e) => res.skipped.push(format!("{}: {e}", c.alias)),
        }
    }
    // Промежуточные серверы (ProxyJump)
    for c in &list {
        if let Some(j) = &c.proxy_jump {
            let target = db.with(|conn| {
                Ok(conn
                    .query_row("SELECT name FROM servers WHERE host = ?1 OR name = ?1 COLLATE NOCASE LIMIT 1", [j], |r| r.get::<_, String>(0))
                    .ok())
            })?;
            if let Some(name) = target {
                let _ = db.with(|conn| servers::link_jump_by_name(conn, &c.alias, &name));
            }
        }
    }
    Ok(res)
}

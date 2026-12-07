//! Бэкапы restic: задания в локальной базе и генерация файлов, которые ставятся на сервер.
//! Расписание живёт на сервере (systemd timer), приложение только настраивает и смотрит статус.

use std::collections::BTreeMap;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::archive::quote;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Retention {
    pub daily: u32,
    pub weekly: u32,
    pub monthly: u32,
}

impl Default for Retention {
    fn default() -> Self {
        Self { daily: 7, weekly: 4, monthly: 6 }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub server_id: String,
    pub name: String,
    pub sources: Vec<String>,
    pub excludes: Vec<String>,
    pub repo_url: String,
    pub schedule: String,
    pub retention: Retention,
    pub enabled: bool,
    pub installed: bool,
    /// Имена переменных окружения для приёмника (значения хранятся только в keyring).
    pub env_keys: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobInput {
    pub id: Option<String>,
    pub server_id: String,
    pub name: String,
    pub sources: Vec<String>,
    pub excludes: Vec<String>,
    pub repo_url: String,
    pub schedule: String,
    pub retention: Retention,
    pub enabled: bool,
    /// Пустой пароль: при создании сгенерируем, при правке оставим прежний.
    pub password: Option<String>,
    /// `None` при правке: оставить прежние переменные.
    pub env: Option<BTreeMap<String, String>>,
}

/// То, что лежит в keyring под `repo_secret_ref`.
#[derive(Debug, Serialize, Deserialize, Default)]
pub struct JobSecret {
    pub password: String,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
}

pub fn short_id(id: &str) -> String {
    id.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect()
}

pub fn unit_name(id: &str) -> String {
    format!("vpsdesk-{}", short_id(id))
}

pub fn conf_dir(id: &str) -> String {
    format!("/etc/vpsdesk/{}", short_id(id))
}

pub fn state_dir(id: &str) -> String {
    format!("/var/lib/vpsdesk/{}", short_id(id))
}

fn no_ctrl(s: &str) -> bool {
    !s.chars().any(|c| c.is_control())
}

pub fn validate(input: &JobInput) -> AppResult<()> {
    if input.name.trim().is_empty() {
        return Err(AppError::Invalid("Укажите название задания.".into()));
    }
    if !no_ctrl(&input.name) {
        return Err(AppError::Invalid("В названии не должно быть переводов строк.".into()));
    }
    if input.sources.is_empty() {
        return Err(AppError::Invalid("Добавьте хотя бы одну папку для бэкапа.".into()));
    }
    for s in &input.sources {
        if !s.starts_with('/') || !no_ctrl(s) {
            return Err(AppError::Invalid(format!("Путь «{s}» должен быть абсолютным (начинаться с «/»).")));
        }
    }
    if input.excludes.iter().any(|e| !no_ctrl(e) || e.trim().is_empty()) {
        return Err(AppError::Invalid("Исключения: по одному шаблону в строке, без служебных символов.".into()));
    }
    if input.repo_url.trim().is_empty() || !no_ctrl(&input.repo_url) {
        return Err(AppError::Invalid("Укажите, куда складывать бэкапы (репозиторий restic).".into()));
    }
    let sch = input.schedule.trim();
    if sch.is_empty() || !sch.chars().all(|c| c.is_ascii_alphanumeric() || " *:,./~-".contains(c)) {
        return Err(AppError::Invalid("Расписание: формат systemd, например «*-*-* 03:00:00».".into()));
    }
    if let Some(env) = &input.env {
        for k in env.keys() {
            let ok = k.chars().next().is_some_and(|c| c.is_ascii_uppercase())
                && k.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
            if !ok || k == "RESTIC_PASSWORD" || k == "RESTIC_REPOSITORY" {
                return Err(AppError::Invalid(format!("Недопустимое имя переменной: {k}.")));
            }
        }
        if env.values().any(|v| v.contains('\n') || v.contains('\0')) {
            return Err(AppError::Invalid("Значения переменных должны быть в одну строку.".into()));
        }
    }
    Ok(())
}

// ---------- База ----------

fn json_list(s: &str) -> Vec<String> {
    serde_json::from_str(s).unwrap_or_default()
}

pub fn list(conn: &Connection, server_id: &str) -> AppResult<Vec<Job>> {
    let mut st = conn.prepare(
        "SELECT id, server_id, name, sources, excludes, repo_url, schedule, retention, enabled, remote_unit_name
         FROM backup_jobs WHERE server_id = ?1 ORDER BY name COLLATE NOCASE",
    )?;
    let rows = st.query_map([server_id], |r| {
        let retention: String = r.get(7)?;
        Ok(Job {
            id: r.get(0)?,
            server_id: r.get(1)?,
            name: r.get(2)?,
            sources: json_list(&r.get::<_, String>(3)?),
            excludes: json_list(&r.get::<_, String>(4)?),
            repo_url: r.get(5)?,
            schedule: r.get::<_, Option<String>>(6)?.unwrap_or_default(),
            retention: serde_json::from_str(&retention).unwrap_or_default(),
            enabled: r.get::<_, i64>(8)? != 0,
            installed: r.get::<_, Option<String>>(9)?.is_some(),
            env_keys: vec![],
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<(Job, Option<String>)> {
    let server_id: String = conn
        .query_row("SELECT server_id FROM backup_jobs WHERE id = ?1", [id], |r| r.get(0))
        .map_err(|_| AppError::NotFound("задание бэкапа".into()))?;
    let job = list(conn, &server_id)?.into_iter().find(|j| j.id == id).ok_or_else(|| AppError::NotFound("задание бэкапа".into()))?;
    let secret_ref: Option<String> = conn.query_row("SELECT repo_secret_ref FROM backup_jobs WHERE id = ?1", [id], |r| r.get(0))?;
    Ok((job, secret_ref))
}

/// Сохраняет задание. Возвращает id и ссылку на секрет.
pub fn save(conn: &Connection, input: &JobInput, secret_ref: &str) -> AppResult<String> {
    let sources = serde_json::to_string(&input.sources).unwrap();
    let excludes = serde_json::to_string(&input.excludes).unwrap();
    let retention = serde_json::to_string(&input.retention).unwrap();
    match &input.id {
        Some(id) => {
            let n = conn.execute(
                "UPDATE backup_jobs SET name=?2, sources=?3, excludes=?4, repo_url=?5, schedule=?6, retention=?7, enabled=?8,
                 updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?1",
                params![id, input.name.trim(), sources, excludes, input.repo_url.trim(), input.schedule.trim(), retention, input.enabled as i64],
            )?;
            if n == 0 {
                return Err(AppError::NotFound("задание бэкапа".into()));
            }
            Ok(id.clone())
        }
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO backup_jobs (id, server_id, name, kind, sources, excludes, repo_url, repo_secret_ref, schedule, retention, enabled)
                 VALUES (?1, ?2, ?3, 'restic', ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![id, input.server_id, input.name.trim(), sources, excludes, input.repo_url.trim(), secret_ref, input.schedule.trim(), retention, input.enabled as i64],
            )?;
            Ok(id)
        }
    }
}

pub fn set_installed(conn: &Connection, id: &str, unit: Option<&str>) -> AppResult<()> {
    conn.execute("UPDATE backup_jobs SET remote_unit_name = ?2 WHERE id = ?1", params![id, unit])?;
    Ok(())
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM backup_jobs WHERE id = ?1", [id])?;
    Ok(())
}

// ---------- Файлы для сервера ----------

pub fn env_file(repo_url: &str, secret: &JobSecret) -> String {
    let mut s = String::from("# Создано vps-desk. Содержит пароль репозитория: права 600.\n");
    s += &format!("export RESTIC_REPOSITORY={}\n", quote(repo_url));
    s += &format!("export RESTIC_PASSWORD={}\n", quote(&secret.password));
    for (k, v) in &secret.env {
        s += &format!("export {k}={}\n", quote(v));
    }
    s
}

pub fn excludes_file(excludes: &[String]) -> String {
    excludes.iter().map(|e| e.trim()).filter(|e| !e.is_empty()).collect::<Vec<_>>().join("\n") + "\n"
}

pub fn run_script(job: &Job) -> String {
    let id = &job.id;
    let sources = job.sources.iter().map(|s| quote(s)).collect::<Vec<_>>().join(" ");
    let r = &job.retention;
    let mut keep = String::new();
    for (flag, n) in [("--keep-daily", r.daily), ("--keep-weekly", r.weekly), ("--keep-monthly", r.monthly)] {
        if n > 0 {
            keep += &format!(" {flag} {n}");
        }
    }
    let forget = if keep.is_empty() {
        String::new()
    } else {
        format!("restic forget --prune{keep} >> \"$LOG\" 2>&1 || rc=1\n")
    };
    format!(
        r#"#!/bin/sh
# Создано vps-desk, не правьте вручную: файл перезаписывается при установке задания.
set -u
CONF={conf}
STATE={state}
LOG="$STATE/last.log"
mkdir -p "$STATE"
. "$CONF/env"
START=$(date -u +%Y-%m-%dT%H:%M:%SZ)
: > "$LOG"
restic backup --exclude-file "$CONF/excludes" {sources} >> "$LOG" 2>&1
rc=$?
SNAP=$(sed -n 's/^snapshot \([0-9a-f]*\) saved.*/\1/p' "$LOG" | tail -n 1)
if [ "$rc" = 0 ] || [ "$rc" = 3 ]; then
{forget}  if [ "$(date +%u)" = 7 ]; then restic check >> "$LOG" 2>&1 || rc=1; fi
fi
END=$(date -u +%Y-%m-%dT%H:%M:%SZ)
case "$rc" in 0) STATUS=ok;; 3) STATUS=partial;; *) STATUS=error;; esac
printf '{{"job":"%s","status":"%s","code":%s,"started":"%s","finished":"%s","snapshot":"%s"}}\n' "{id}" "$STATUS" "$rc" "$START" "$END" "$SNAP" > "$STATE/last.json"
[ "$STATUS" = error ] && exit 1
exit 0
"#,
        conf = conf_dir(id),
        state = state_dir(id),
    )
}

pub fn service_unit(job: &Job) -> String {
    let name: String = job.name.chars().filter(|c| !c.is_control()).collect();
    format!(
        "[Unit]\nDescription=vps-desk backup: {name}\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=oneshot\nExecStart={}/run.sh\nNice=10\nIOSchedulingClass=idle\n",
        conf_dir(&job.id)
    )
}

pub fn timer_unit(job: &Job) -> String {
    format!(
        "[Unit]\nDescription=vps-desk backup timer: {}\n\n[Timer]\nOnCalendar={}\nPersistent=true\nRandomizedDelaySec=300\n\n[Install]\nWantedBy=timers.target\n",
        job.name.chars().filter(|c| !c.is_control()).collect::<String>(),
        job.schedule
    )
}

pub fn generate_password() -> String {
    // 32 символа из двух UUID без дефисов: 244 бита случайности из ОС.
    format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple())
}

/// Допустимый идентификатор снимка для командной строки.
pub fn valid_snapshot(s: &str) -> bool {
    s == "latest" || (s.len() >= 6 && s.len() <= 64 && s.chars().all(|c| c.is_ascii_hexdigit()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Job {
        Job {
            id: "abcd1234-0000-0000-0000-000000000000".into(),
            server_id: "s".into(),
            name: "Сайт".into(),
            sources: vec!["/var/www".into(), "/etc/it's".into()],
            excludes: vec!["*.log".into()],
            repo_url: "sftp:u@h:/b".into(),
            schedule: "*-*-* 03:00:00".into(),
            retention: Retention { daily: 7, weekly: 0, monthly: 3 },
            enabled: true,
            installed: false,
            env_keys: vec![],
        }
    }

    fn input() -> JobInput {
        JobInput {
            id: None,
            server_id: "s".into(),
            name: "x".into(),
            sources: vec!["/var/www".into()],
            excludes: vec![],
            repo_url: "/backup".into(),
            schedule: "daily".into(),
            retention: Retention::default(),
            enabled: true,
            password: None,
            env: None,
        }
    }

    #[test]
    fn script_quotes_sources_and_retention() {
        let s = run_script(&sample());
        assert!(s.contains("'/var/www' '/etc/it'\\''s'"));
        assert!(s.contains("--keep-daily 7 --keep-monthly 3"));
        assert!(!s.contains("--keep-weekly"));
        assert!(s.contains("CONF=/etc/vpsdesk/abcd1234"));
        assert!(s.contains("last.json"));
        assert!(!s.contains("BYTES"));
    }

    #[test]
    fn env_file_quotes_secrets() {
        let mut sec = JobSecret { password: "p'w".into(), env: BTreeMap::new() };
        sec.env.insert("AWS_SECRET_ACCESS_KEY".into(), "a b".into());
        let e = env_file("s3:host/bucket", &sec);
        assert!(e.contains("RESTIC_PASSWORD='p'\\''w'"));
        assert!(e.contains("export AWS_SECRET_ACCESS_KEY='a b'"));
    }

    #[test]
    fn units_have_schedule() {
        assert!(timer_unit(&sample()).contains("OnCalendar=*-*-* 03:00:00"));
        assert!(service_unit(&sample()).contains("ExecStart=/etc/vpsdesk/abcd1234/run.sh"));
        assert_eq!(unit_name(&sample().id), "vpsdesk-abcd1234");
    }

    #[test]
    fn validation_rules() {
        assert!(validate(&input()).is_ok());
        let mut i = input();
        i.sources = vec!["relative".into()];
        assert!(validate(&i).is_err());
        let mut i = input();
        i.schedule = "daily; rm -rf /".into();
        assert!(validate(&i).is_err());
        let mut i = input();
        i.env = Some(BTreeMap::from([("bad key".to_string(), "v".to_string())]));
        assert!(validate(&i).is_err());
        let mut i = input();
        i.env = Some(BTreeMap::from([("RESTIC_PASSWORD".to_string(), "v".to_string())]));
        assert!(validate(&i).is_err());
    }

    #[test]
    fn snapshot_ids_are_checked() {
        assert!(valid_snapshot("latest"));
        assert!(valid_snapshot("a1b2c3d4"));
        assert!(!valid_snapshot("a1; reboot"));
        assert!(!valid_snapshot("abc"));
    }

    #[test]
    fn crud_roundtrip() {
        let conn = crate::db::open_in_memory().unwrap();
        conn.execute("INSERT INTO servers (id, name, host, port, username, auth_type) VALUES ('s','n','h',22,'u','password')", []).unwrap();
        let id = save(&conn, &input(), "ref1").unwrap();
        let (job, r) = get(&conn, &id).unwrap();
        assert_eq!(job.name, "x");
        assert_eq!(r.as_deref(), Some("ref1"));
        assert!(!job.installed);
        set_installed(&conn, &id, Some("vpsdesk-x")).unwrap();
        assert!(list(&conn, "s").unwrap()[0].installed);
        delete(&conn, &id).unwrap();
        assert!(list(&conn, "s").unwrap().is_empty());
    }
}

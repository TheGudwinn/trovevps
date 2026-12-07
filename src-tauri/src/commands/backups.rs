use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::archive::quote;
use crate::audit;
use crate::backups::{self, Job, JobInput, JobSecret};
use crate::commands::servers::session_for;
use crate::commands::sftp::sftp_for;
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::secrets;
use crate::sftp::{self, SftpPool};
use crate::ssh::{self, Session, SshPool};

fn load(db: &Db, id: &str) -> AppResult<(Job, JobSecret)> {
    let (job, secret_ref) = db.with(|c| backups::get(c, id))?;
    let raw = match secret_ref {
        Some(r) => secrets::get(&r)?,
        None => None,
    };
    let secret = raw.map(|s| serde_json::from_str(&s).unwrap_or_default()).unwrap_or_default();
    Ok((job, secret))
}

/// Команда на сервере с загруженным окружением задания. Ненулевой код превращается в ошибку.
async fn run(ssh: &Session, cmd: &str, secs: u64) -> AppResult<String> {
    let out = ssh::exec(ssh, cmd, Duration::from_secs(secs)).await?;
    if out.code == Some(0) {
        Ok(out.stdout)
    } else {
        let err = if out.stderr.trim().is_empty() { out.stdout.trim().to_string() } else { out.stderr.trim().to_string() };
        let tail: String = err.chars().rev().take(600).collect::<Vec<_>>().into_iter().rev().collect();
        Err(AppError::Ssh(format!("Сервер ответил ошибкой: {tail}")))
    }
}

fn with_env(job: &Job, cmd: &str) -> String {
    format!("set -a; . {}/env; set +a; {cmd}", backups::conf_dir(&job.id))
}

fn audit_ok(db: &Db, server_id: &str, action: &str, target: &str, res: &AppResult<impl Sized>) {
    let _ = db.with(|c| match res {
        Ok(_) => audit::log(c, Some(server_id), action, Some(target), "ok", None),
        Err(e) => audit::log(c, Some(server_id), action, Some(target), "error", Some(&e.to_string())),
    });
}

#[tauri::command]
pub fn backup_jobs_list(db: State<'_, Db>, server_id: String) -> AppResult<Vec<Job>> {
    let mut jobs = db.with(|c| backups::list(c, &server_id))?;
    for j in &mut jobs {
        if let Ok((_, s)) = load(&db, &j.id) {
            j.env_keys = s.env.keys().cloned().collect();
        }
    }
    Ok(jobs)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub job: Job,
    /// Показывается один раз: без него бэкапы не открыть.
    pub generated_password: Option<String>,
}

#[tauri::command]
pub fn backup_job_save(db: State<'_, Db>, input: JobInput) -> AppResult<SaveResult> {
    backups::validate(&input)?;
    let mut generated = None;
    let (secret_ref, mut secret) = match &input.id {
        Some(id) => {
            let (_, r) = db.with(|c| backups::get(c, id))?;
            let (_, s) = load(&db, id)?;
            (r.unwrap_or_else(|| secrets::new_ref("backup")), s)
        }
        None => (secrets::new_ref("backup"), JobSecret::default()),
    };
    match input.password.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(p) => secret.password = p.to_string(),
        None if secret.password.is_empty() => {
            secret.password = backups::generate_password();
            generated = Some(secret.password.clone());
        }
        None => {}
    }
    if let Some(env) = &input.env {
        secret.env = env.clone();
    }
    secrets::put(&secret_ref, &serde_json::to_string(&secret).unwrap())?;
    let id = db.with(|c| backups::save(c, &input, &secret_ref))?;
    let job = db.with(|c| backups::get(c, &id))?.0;
    Ok(SaveResult { job, generated_password: generated })
}

#[tauri::command]
pub fn backup_password_get(db: State<'_, Db>, id: String) -> AppResult<String> {
    Ok(load(&db, &id)?.1.password)
}

/// Устанавливает или обновляет задание на сервере: скрипт, окружение, таймер, инициализация репозитория.
#[tauri::command]
pub async fn backup_install(
    db: State<'_, Db>,
    pool: State<'_, SshPool>,
    sftps: State<'_, SftpPool>,
    id: String,
) -> AppResult<String> {
    let (job, secret) = load(&db, &id)?;
    let res = install(&db, &pool, &sftps, &job, &secret).await;
    audit_ok(&db, &job.server_id, "backup.install", &job.name, &res);
    res
}

async fn install(db: &Db, pool: &SshPool, sftps: &SftpPool, job: &Job, secret: &JobSecret) -> AppResult<String> {
    let ssh = session_for(db, pool, &job.server_id).await?;
    let probe = run(&ssh, "id -u; command -v restic || echo NO_RESTIC; command -v systemctl || echo NO_SYSTEMD", 20).await?;
    let lines: Vec<&str> = probe.lines().collect();
    if lines.first() != Some(&"0") {
        return Err(AppError::Invalid("Установка требует root: подключитесь к серверу пользователем root (sudo пока не поддерживается).".into()));
    }
    if probe.contains("NO_RESTIC") {
        return Err(AppError::Invalid("На сервере не установлен restic. Установите его (например, apt install restic) и повторите.".into()));
    }
    if probe.contains("NO_SYSTEMD") {
        return Err(AppError::Invalid("На сервере нет systemd: расписание через cron пока не поддерживается.".into()));
    }

    let conf = backups::conf_dir(&job.id);
    let unit = backups::unit_name(&job.id);
    run(&ssh, &format!("umask 077; mkdir -p {} {}", quote(&conf), quote(&backups::state_dir(&job.id))), 20).await?;

    let s = sftp_for(db, pool, sftps, &job.server_id).await?;
    let put = |path: String, body: String, mode: u32| {
        let s = s.clone();
        async move {
            s.write(path.as_str(), body.as_bytes()).await.map_err(|e| AppError::Ssh(format!("Не удалось записать {path}: {e}")))?;
            sftp::chmod(&s, &path, mode).await
        }
    };
    put(format!("{conf}/env"), backups::env_file(&job.repo_url, secret), 0o600).await?;
    put(format!("{conf}/excludes"), backups::excludes_file(&job.excludes), 0o644).await?;
    put(format!("{conf}/run.sh"), backups::run_script(job), 0o755).await?;
    put(format!("/etc/systemd/system/{unit}.service"), backups::service_unit(job), 0o644).await?;
    put(format!("/etc/systemd/system/{unit}.timer"), backups::timer_unit(job), 0o644).await?;

    // Репозиторий создаём только если его ещё нет, чтобы не затереть чужие бэкапы.
    let init = run(&ssh, &with_env(job, "restic cat config >/dev/null 2>&1 && echo EXISTS || restic init 2>&1"), 120).await?;
    let action = if job.enabled { format!("enable --now {unit}.timer") } else { format!("disable --now {unit}.timer") };
    run(&ssh, &format!("systemctl daemon-reload && systemctl {action}"), 30).await?;
    db.with(|c| backups::set_installed(c, &job.id, Some(&unit)))?;
    Ok(if init.contains("EXISTS") { "Репозиторий уже был, подключили его. Таймер настроен.".into() } else { "Репозиторий создан, таймер настроен.".into() })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub timer_active: bool,
    pub running: bool,
    pub next_run: Option<String>,
    pub last: Option<Value>,
    pub log_tail: String,
}

#[tauri::command]
pub async fn backup_status(db: State<'_, Db>, pool: State<'_, SshPool>, id: String) -> AppResult<Status> {
    let (job, _) = load(&db, &id)?;
    let ssh = session_for(&db, &pool, &job.server_id).await?;
    let unit = backups::unit_name(&job.id);
    let state = backups::state_dir(&job.id);
    let cmd = format!(
        "echo \"T:$(systemctl is-active {unit}.timer 2>/dev/null)\"; echo \"S:$(systemctl is-active {unit}.service 2>/dev/null)\"; \
         echo \"N:$(systemctl show {unit}.timer -p NextElapseUSecRealtime --value 2>/dev/null)\"; \
         echo '---JSON'; cat {s}/last.json 2>/dev/null; echo '---LOG'; tail -n 25 {s}/last.log 2>/dev/null; true",
        s = quote(&state)
    );
    let out = ssh::exec(&ssh, &cmd, Duration::from_secs(20)).await?.stdout;
    let (head, rest) = out.split_once("---JSON").unwrap_or((&out, ""));
    let (json, log) = rest.split_once("---LOG").unwrap_or((rest, ""));
    let field = |p: &str| head.lines().find_map(|l| l.strip_prefix(p)).map(str::trim).unwrap_or("").to_string();
    Ok(Status {
        timer_active: field("T:") == "active",
        running: matches!(field("S:").as_str(), "active" | "activating"),
        next_run: Some(field("N:")).filter(|s| !s.is_empty() && s != "n/a"),
        last: serde_json::from_str(json.trim()).ok(),
        log_tail: log.trim().to_string(),
    })
}

#[tauri::command]
pub async fn backup_run_now(db: State<'_, Db>, pool: State<'_, SshPool>, id: String) -> AppResult<()> {
    let (job, _) = load(&db, &id)?;
    let ssh = session_for(&db, &pool, &job.server_id).await?;
    let res = run(&ssh, &format!("systemctl start --no-block {}.service", backups::unit_name(&job.id)), 20).await.map(|_| ());
    audit_ok(&db, &job.server_id, "backup.run", &job.name, &res);
    res
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub id: String,
    pub time: String,
    pub hostname: String,
    pub paths: Vec<String>,
}

#[tauri::command]
pub async fn backup_snapshots(db: State<'_, Db>, pool: State<'_, SshPool>, id: String) -> AppResult<Vec<Snapshot>> {
    let (job, _) = load(&db, &id)?;
    let ssh = session_for(&db, &pool, &job.server_id).await?;
    let out = run(&ssh, &with_env(&job, "restic snapshots --json"), 120).await?;
    let v: Value = serde_json::from_str(out.trim()).map_err(|_| AppError::Ssh("Не удалось разобрать список снимков.".into()))?;
    let mut list: Vec<Snapshot> = v
        .as_array()
        .map(|a| {
            a.iter()
                .map(|s| Snapshot {
                    id: s["short_id"].as_str().unwrap_or("").to_string(),
                    time: s["time"].as_str().unwrap_or("").to_string(),
                    hostname: s["hostname"].as_str().unwrap_or("").to_string(),
                    paths: s["paths"].as_array().map(|p| p.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default(),
                })
                .collect()
        })
        .unwrap_or_default();
    list.reverse();
    Ok(list)
}

/// Предпросмотр содержимого снимка (первые 300 строк).
#[tauri::command]
pub async fn backup_snapshot_ls(db: State<'_, Db>, pool: State<'_, SshPool>, id: String, snapshot: String) -> AppResult<String> {
    if !backups::valid_snapshot(&snapshot) {
        return Err(AppError::Invalid("Некорректный идентификатор снимка.".into()));
    }
    let (job, _) = load(&db, &id)?;
    let ssh = session_for(&db, &pool, &job.server_id).await?;
    run(&ssh, &with_env(&job, &format!("restic ls {snapshot} | head -n 300")), 120).await
}

/// Восстановление в указанную папку на сервере. Поверх рабочих файлов не пишем без явного пути.
#[tauri::command]
pub async fn backup_restore(db: State<'_, Db>, pool: State<'_, SshPool>, id: String, snapshot: String, target: String) -> AppResult<String> {
    if !backups::valid_snapshot(&snapshot) {
        return Err(AppError::Invalid("Некорректный идентификатор снимка.".into()));
    }
    let t = target.trim().trim_end_matches('/');
    if !t.starts_with('/') || t.is_empty() || t.chars().any(|c| c.is_control()) {
        return Err(AppError::Invalid("Укажите абсолютную папку, куда восстанавливать (не «/»).".into()));
    }
    let (job, _) = load(&db, &id)?;
    let ssh = session_for(&db, &pool, &job.server_id).await?;
    let res = run(&ssh, &with_env(&job, &format!("restic restore {snapshot} --target {} 2>&1 | tail -n 15", quote(t))), 3600).await;
    audit_ok(&db, &job.server_id, "backup.restore", &format!("{snapshot} -> {t}"), &res);
    res
}

/// Удаляет задание. С `uninstall` ещё и снимает таймер с сервера; сам репозиторий с бэкапами не трогаем.
#[tauri::command]
pub async fn backup_job_delete(db: State<'_, Db>, pool: State<'_, SshPool>, id: String, uninstall: bool) -> AppResult<()> {
    let (job, secret_ref) = db.with(|c| backups::get(c, &id))?;
    if uninstall && job.installed {
        let ssh = session_for(&db, &pool, &job.server_id).await?;
        let unit = backups::unit_name(&job.id);
        let cmd = format!(
            "systemctl disable --now {unit}.timer 2>/dev/null; rm -f /etc/systemd/system/{unit}.service /etc/systemd/system/{unit}.timer; rm -rf {} {}; systemctl daemon-reload",
            quote(&backups::conf_dir(&job.id)),
            quote(&backups::state_dir(&job.id))
        );
        let res = run(&ssh, &cmd, 30).await.map(|_| ());
        audit_ok(&db, &job.server_id, "backup.uninstall", &job.name, &res);
        res?;
    }
    db.with(|c| backups::delete(c, &id))?;
    // Пароль репозитория удаляется вместе с заданием: интерфейс предупреждает, что его нужно сохранить заранее.
    if let Some(r) = secret_ref {
        let _ = secrets::delete(&r);
    }
    Ok(())
}

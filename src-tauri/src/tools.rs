//! Вспомогательные возможности: проверка безопасности сервера, импорт PuTTY, экспорт и импорт данных.
//! Чистая логика без SSH, чтобы её можно было проверять тестами.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::ssh_config::Candidate;

// ---------- Проверка безопасности ----------

/// Скрипт только читает настройки, ничего не меняет. Вывод: строки `ключ=значение`.
pub const SECURITY_SCRIPT: &str = r#"sh -c 'cf="/etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf"; v() { cat $cf 2>/dev/null | grep -iE "^[[:space:]]*$1[[:space:]]" | tail -1 | awk "{print \$2}"; }; echo "port=$(v Port)"; echo "rootlogin=$(v PermitRootLogin)"; echo "passauth=$(v PasswordAuthentication)"; echo "ufw=$(if command -v ufw >/dev/null 2>&1; then ufw status 2>/dev/null | head -1; else echo none; fi)"; echo "f2b=$(systemctl is-active fail2ban 2>/dev/null | head -1)"; echo "autoupd=$(if [ -e /etc/apt/apt.conf.d/20auto-upgrades ]; then echo yes; else echo no; fi)"; echo "listen=$(ss -tlnH 2>/dev/null | awk "{print \$4}" | tr "\n" " ")"; echo "uid=$(id -u)"'"#;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CheckItem {
    pub id: &'static str,
    pub title: &'static str,
    /// "ok" | "warn" | "info"
    pub status: &'static str,
    pub detail: String,
    /// Команда, которую можно выполнить в терминале самому. Приложение её не запускает.
    pub fix: Option<String>,
}

fn kv(output: &str, key: &str) -> String {
    output
        .lines()
        .find_map(|l| l.strip_prefix(key).and_then(|r| r.strip_prefix('=')))
        .unwrap_or("")
        .trim()
        .to_string()
}

const DB_PORTS: &[(&str, &str)] = &[("3306", "MySQL"), ("5432", "PostgreSQL"), ("6379", "Redis"), ("27017", "MongoDB"), ("9200", "Elasticsearch"), ("11211", "Memcached")];

pub fn evaluate_security(output: &str) -> Vec<CheckItem> {
    let mut items = Vec::new();

    let root = kv(output, "rootlogin").to_lowercase();
    items.push(match root.as_str() {
        "yes" => CheckItem {
            id: "root",
            title: "Вход под root",
            status: "warn",
            detail: "Вход под root по паролю разрешён. Если пароль подберут, сервер потерян сразу целиком.".into(),
            fix: Some("sudo sed -i 's/^#\\?PermitRootLogin.*/PermitRootLogin prohibit-password/' /etc/ssh/sshd_config && sudo systemctl reload ssh".into()),
        },
        "no" => CheckItem { id: "root", title: "Вход под root", status: "ok", detail: "Вход под root запрещён.".into(), fix: None },
        _ => CheckItem {
            id: "root",
            title: "Вход под root",
            status: "ok",
            detail: "Под root можно войти только по ключу, это нормально.".into(),
            fix: None,
        },
    });

    let pass = kv(output, "passauth").to_lowercase();
    items.push(if pass == "no" {
        CheckItem { id: "password", title: "Вход по паролю", status: "ok", detail: "Вход по паролю выключен, остаются только ключи.".into(), fix: None }
    } else {
        CheckItem {
            id: "password",
            title: "Вход по паролю",
            status: "warn",
            detail: "Сервер принимает пароли, значит боты могут их подбирать. Лучше входить только по ключу. Сначала убедитесь, что ключ работает, иначе потеряете доступ.".into(),
            fix: Some("sudo sed -i 's/^#\\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config && sudo systemctl reload ssh".into()),
        }
    });

    let port = kv(output, "port");
    items.push(if port.is_empty() || port == "22" {
        CheckItem {
            id: "port",
            title: "Порт SSH",
            status: "info",
            detail: "Стандартный порт 22: на него постоянно стучатся боты. С ключами и fail2ban это не опасно, смена порта лишь уменьшает шум в логах.".into(),
            fix: None,
        }
    } else {
        CheckItem { id: "port", title: "Порт SSH", status: "ok", detail: format!("Нестандартный порт {port}."), fix: None }
    });

    let ufw = kv(output, "ufw");
    items.push(if ufw.starts_with("Status: active") {
        CheckItem { id: "firewall", title: "Файрвол", status: "ok", detail: "ufw включён.".into(), fix: None }
    } else if ufw.starts_with("Status: inactive") {
        CheckItem {
            id: "firewall",
            title: "Файрвол",
            status: "warn",
            detail: "ufw установлен, но выключен: любой открытый порт виден из интернета. Сначала разрешите SSH, потом включайте.".into(),
            fix: Some("sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw --force enable".into()),
        }
    } else if ufw == "none" {
        CheckItem {
            id: "firewall",
            title: "Файрвол",
            status: "info",
            detail: "ufw не установлен. Возможно, файрвол настроен иначе (nftables, firewalld) или у хостинга. Проверьте.".into(),
            fix: Some("sudo apt install -y ufw".into()),
        }
    } else {
        CheckItem { id: "firewall", title: "Файрвол", status: "info", detail: "Состояние файрвола узнать не удалось (нужны права root).".into(), fix: None }
    });

    let f2b = kv(output, "f2b");
    items.push(if f2b == "active" {
        CheckItem { id: "fail2ban", title: "Защита от подбора", status: "ok", detail: "fail2ban работает: после нескольких неудачных входов адрес блокируется.".into(), fix: None }
    } else {
        CheckItem {
            id: "fail2ban",
            title: "Защита от подбора",
            status: "info",
            detail: "fail2ban не запущен. Он блокирует адреса, которые подбирают пароль.".into(),
            fix: Some("sudo apt install -y fail2ban && sudo systemctl enable --now fail2ban".into()),
        }
    });

    items.push(if kv(output, "autoupd") == "yes" {
        CheckItem { id: "updates", title: "Автообновления безопасности", status: "ok", detail: "Автоматические обновления включены.".into(), fix: None }
    } else {
        CheckItem {
            id: "updates",
            title: "Автообновления безопасности",
            status: "info",
            detail: "Автообновления безопасности не найдены (на Debian и Ubuntu это unattended-upgrades).".into(),
            fix: Some("sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades".into()),
        }
    });

    let listen = kv(output, "listen");
    let exposed: Vec<&str> = listen
        .split_whitespace()
        .filter(|a| !(a.starts_with("127.") || a.starts_with("[::1]") || a.starts_with("localhost")))
        .collect();
    let risky: Vec<String> = exposed
        .iter()
        .filter_map(|a| {
            let port = a.rsplit(':').next()?;
            DB_PORTS.iter().find(|(p, _)| *p == port).map(|(p, n)| format!("{n} ({p})"))
        })
        .collect();
    items.push(if !risky.is_empty() {
        CheckItem {
            id: "exposed",
            title: "Открытые порты",
            status: "warn",
            detail: format!("Базы слушают все адреса: {}. Их лучше закрыть от интернета (слушать только 127.0.0.1 или закрыть файрволом).", risky.join(", ")),
            fix: None,
        }
    } else {
        let ports: Vec<String> = exposed.iter().filter_map(|a| a.rsplit(':').next().map(str::to_string)).collect();
        let mut uniq = ports.clone();
        uniq.sort();
        uniq.dedup();
        CheckItem {
            id: "exposed",
            title: "Открытые порты",
            status: "ok",
            detail: if uniq.is_empty() { "Снаружи ничего не слушает.".into() } else { format!("Снаружи слушают порты: {}. Баз данных среди них нет.", uniq.join(", ")) },
            fix: None,
        }
    });

    items
}

// ---------- PuTTY ----------

fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Разбор вывода `reg query HKCU\Software\SimonTatham\PuTTY\Sessions /s`.
pub fn parse_putty(text: &str) -> Vec<Candidate> {
    let mut out = Vec::new();
    let mut cur: Option<Candidate> = None;
    let mut protocol_ok = true;
    let flush = |cur: &mut Option<Candidate>, ok: bool, out: &mut Vec<Candidate>| {
        if let Some(c) = cur.take() {
            if ok && !c.host.is_empty() {
                out.push(c);
            }
        }
    };
    for line in text.lines() {
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        if t.to_uppercase().starts_with("HKEY_") {
            flush(&mut cur, protocol_ok, &mut out);
            protocol_ok = true;
            let name = url_decode(t.rsplit('\\').next().unwrap_or(""));
            cur = Some(Candidate { alias: name, port: 22, ..Default::default() });
            continue;
        }
        let Some(c) = cur.as_mut() else { continue };
        let mut it = t.split_whitespace();
        let (Some(key), Some(_kind)) = (it.next(), it.next()) else { continue };
        let rest = it.collect::<Vec<_>>().join(" ");
        let rest = rest.trim();
        match key {
            "HostName" => c.host = rest.to_string(),
            "UserName" => c.user = rest.to_string(),
            "Protocol" => protocol_ok = rest.eq_ignore_ascii_case("ssh"),
            "PortNumber" => {
                if let Some(h) = rest.strip_prefix("0x") {
                    if let Ok(p) = u16::from_str_radix(h, 16) {
                        c.port = p;
                    }
                }
            }
            "PublicKeyFile" if !rest.is_empty() => c.identity_file = Some(rest.to_string()),
            _ => {}
        }
    }
    flush(&mut cur, protocol_ok, &mut out);
    out.retain(|c| c.alias != "Default Settings");
    out
}

// ---------- Экспорт и импорт ----------

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportServer {
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_type: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    /// Имя промежуточного сервера.
    #[serde(default)]
    pub jump: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSnippet {
    pub title: String,
    pub command: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFile {
    pub app: String,
    pub version: u32,
    pub servers: Vec<ExportServer>,
    #[serde(default)]
    pub snippets: Vec<ExportSnippet>,
}

/// Без паролей, ключей и отпечатков: файл безопасно хранить и пересылать.
pub fn export(conn: &Connection) -> AppResult<ExportFile> {
    let servers = crate::servers::list(conn)?;
    let names: std::collections::HashMap<&str, &str> = servers.iter().map(|s| (s.id.as_str(), s.name.as_str())).collect();
    let out_servers = servers
        .iter()
        .map(|s| ExportServer {
            name: s.name.clone(),
            host: s.host.clone(),
            port: s.port,
            username: s.username.clone(),
            auth_type: s.auth_type.clone(),
            color: s.color.clone(),
            tags: s.tags.clone(),
            jump: s.jump_server_id.as_deref().and_then(|j| names.get(j)).map(|n| n.to_string()),
        })
        .collect();
    let snippets = crate::snippets::list(conn, None)?
        .into_iter()
        .filter(|s| s.server_id.is_none())
        .map(|s| ExportSnippet { title: s.title, command: s.command })
        .collect();
    Ok(ExportFile { app: "TroveVPS".into(), version: 1, servers: out_servers, snippets })
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub servers: u32,
    pub snippets: u32,
    pub skipped: u32,
}

pub fn import(conn: &Connection, file: &ExportFile) -> AppResult<ImportSummary> {
    if file.app != "TroveVPS" || file.version != 1 {
        return Err(AppError::Invalid("Это не файл экспорта TroveVPS или он новее приложения".into()));
    }
    let mut sum = ImportSummary::default();
    for s in &file.servers {
        let exists: Option<String> = conn
            .query_row(
                "SELECT id FROM servers WHERE host = ?1 AND port = ?2 AND username = ?3",
                params![s.host, s.port, s.username],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_some() {
            sum.skipped += 1;
            continue;
        }
        crate::servers::insert_stub(conn, &s.name, &s.host, s.port, &s.username, &s.auth_type, s.color.as_deref(), &s.tags)?;
        sum.servers += 1;
    }
    for s in &file.servers {
        if let Some(j) = &s.jump {
            let _ = crate::servers::link_jump_by_name(conn, &s.name, j);
        }
    }
    for sn in &file.snippets {
        let dup: Option<String> = conn
            .query_row("SELECT id FROM snippets WHERE title = ?1 AND command = ?2", params![sn.title, sn.command], |r| r.get(0))
            .optional()?;
        if dup.is_none() {
            crate::snippets::save(conn, crate::snippets::SnippetInput { id: None, title: sn.title.clone(), command: sn.command.clone(), server_id: None })?;
            sum.snippets += 1;
        }
    }
    Ok(sum)
}

// ---------- Бэкапы на карточках ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupBadge {
    pub server_id: String,
    pub jobs: u32,
    pub installed: u32,
}

/// По данным локальной базы, без обращения к серверам.
pub fn backup_badges(conn: &Connection) -> AppResult<Vec<BackupBadge>> {
    let mut st = conn.prepare(
        "SELECT server_id, count(*), sum(CASE WHEN remote_unit_name IS NOT NULL AND enabled = 1 THEN 1 ELSE 0 END)
         FROM backup_jobs GROUP BY server_id",
    )?;
    let rows = st.query_map([], |r| Ok(BackupBadge { server_id: r.get(0)?, jobs: r.get::<_, i64>(1)? as u32, installed: r.get::<_, i64>(2)? as u32 }))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    #[test]
    fn security_flags_risky_setup() {
        let out = "port=\nrootlogin=yes\npasscheck\npassauth=\nufw=Status: inactive\nf2b=\nautoupd=no\nlisten=0.0.0.0:22 *:3306 127.0.0.1:5432 [::]:80 \nuid=0\n";
        let items = evaluate_security(out);
        let st = |id: &str| items.iter().find(|i| i.id == id).unwrap().status;
        assert_eq!(st("root"), "warn");
        assert_eq!(st("password"), "warn");
        assert_eq!(st("firewall"), "warn");
        assert_eq!(st("exposed"), "warn", "MySQL на всех адресах");
        let exposed = items.iter().find(|i| i.id == "exposed").unwrap();
        assert!(exposed.detail.contains("MySQL") && !exposed.detail.contains("PostgreSQL"), "{}", exposed.detail);
    }

    #[test]
    fn security_accepts_hardened_setup() {
        let out = "port=2222\nrootlogin=no\npassauth=no\nufw=Status: active\nf2b=active\nautoupd=yes\nlisten=0.0.0.0:2222 *:443 127.0.0.1:5432\n";
        let items = evaluate_security(out);
        assert!(items.iter().all(|i| i.status == "ok"), "{items:?}");
    }

    #[test]
    fn parses_putty_registry_dump() {
        let text = "\r\nHKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings\r\n    HostName    REG_SZ    \r\n\r\nHKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\My%20VPS\r\n    HostName    REG_SZ    203.0.113.5\r\n    Protocol    REG_SZ    ssh\r\n    PortNumber    REG_DWORD    0x8ae\r\n    UserName    REG_SZ    deploy\r\n    PublicKeyFile    REG_SZ    C:\\keys\\a.ppk\r\n\r\nHKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\serial\r\n    HostName    REG_SZ    COM1\r\n    Protocol    REG_SZ    serial\r\n";
        let c = parse_putty(text);
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].alias, "My VPS");
        assert_eq!(c[0].port, 2222);
        assert_eq!(c[0].user, "deploy");
        assert_eq!(c[0].identity_file.as_deref(), Some("C:\\keys\\a.ppk"));
    }

    #[test]
    fn export_has_no_secrets_and_roundtrips() {
        let a = db::open_in_memory().unwrap();
        crate::servers::insert_stub(&a, "bastion", "1.1.1.1", 22, "root", "key", None, &["prod".into()]).unwrap();
        crate::servers::insert_stub(&a, "inner", "10.0.0.2", 22, "root", "password", Some("#aabbcc"), &[]).unwrap();
        crate::servers::link_jump_by_name(&a, "inner", "bastion").unwrap();
        crate::snippets::save(&a, crate::snippets::SnippetInput { id: None, title: "Диск".into(), command: "df -h".into(), server_id: None }).unwrap();
        let file = export(&a).unwrap();
        let json = serde_json::to_string(&file).unwrap();
        assert!(!json.contains("password\":\"") && !json.contains("privateKey"));

        let b = db::open_in_memory().unwrap();
        let parsed: ExportFile = serde_json::from_str(&json).unwrap();
        let sum = import(&b, &parsed).unwrap();
        assert_eq!(sum, ImportSummary { servers: 2, snippets: 1, skipped: 0 });
        let again = import(&b, &parsed).unwrap();
        assert_eq!(again, ImportSummary { servers: 0, snippets: 0, skipped: 2 });
        let inner = crate::servers::list(&b).unwrap().into_iter().find(|s| s.name == "inner").unwrap();
        assert!(inner.jump_server_id.is_some(), "цепочка восстановилась");
    }

    #[test]
    fn badges_count_jobs() {
        let conn = db::open_in_memory().unwrap();
        conn.execute("INSERT INTO servers(id,name,host,username,auth_type) VALUES ('s1','a','h','u','agent')", []).unwrap();
        conn.execute("INSERT INTO backup_jobs(id,server_id,name,kind,repo_url,remote_unit_name) VALUES ('j1','s1','n','restic','r','unit')", []).unwrap();
        conn.execute("INSERT INTO backup_jobs(id,server_id,name,kind,repo_url) VALUES ('j2','s1','n2','restic','r')", []).unwrap();
        let b = backup_badges(&conn).unwrap();
        assert_eq!((b[0].jobs, b[0].installed), (2, 1));
    }
}

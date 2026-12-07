//! Что живёт на сервере: сайты, контейнеры, службы, проекты, и что занимает диск.
//! Скрипты только читают. Разбор вынесен в чистые функции, чтобы проверять тестами.

use serde::Serialize;

use crate::error::{AppError, AppResult};

// ---------- Диск ----------

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiskEntry {
    pub path: String,
    pub size_kb: u64,
}

/// Путь попадает в команду, поэтому допускаем только безопасные символы.
pub fn check_path(path: &str) -> AppResult<()> {
    let ok = path.starts_with('/')
        && !path.contains("..")
        && path.len() < 300
        && path.chars().all(|c| c.is_ascii_alphanumeric() || "/._-+@".contains(c));
    if ok { Ok(()) } else { Err(AppError::Invalid("Путь указан неверно: нужен абсолютный путь без пробелов и спецсимволов".into())) }
}

pub fn disk_script(path: &str) -> String {
    format!("sh -c 'timeout 60 du -xk --max-depth=1 {path} 2>/dev/null | sort -rn | head -60'")
}

pub fn parse_du(out: &str) -> Vec<DiskEntry> {
    out.lines()
        .filter_map(|l| {
            let (size, path) = l.split_once(char::is_whitespace)?;
            Some(DiskEntry { path: path.trim().to_string(), size_kb: size.trim().parse().ok()? })
        })
        .collect()
}

// ---------- Инвентарь ----------

pub const INVENTORY_SCRIPT: &str = r###"sh -c '
echo "##nginx"
(nginx -T 2>/dev/null || cat /etc/nginx/nginx.conf /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf 2>/dev/null)
echo "##docker"
docker ps -as --format "{{.Names}}|{{.Image}}|{{.Status}}|{{.Size}}|{{.Ports}}|{{.Label \"com.docker.compose.project.working_dir\"}}" 2>/dev/null
echo "##services"
for u in /etc/systemd/system/*.service; do
  [ -f "$u" ] && [ ! -L "$u" ] || continue
  n=$(basename "$u")
  echo "$n|$(systemctl is-active "$n" 2>/dev/null)|$(grep -m1 "^WorkingDirectory=" "$u" | cut -d= -f2)|$(grep -m1 "^ExecStart=" "$u" | cut -d= -f2-)"
done
echo "##pm2"
pm2 jlist 2>/dev/null | head -c 100000
echo
echo "##ports"
ss -tlnpH 2>/dev/null | while read -r a b c d e f; do
  pid=$(echo "$f" | grep -o "pid=[0-9]*" | head -1 | cut -d= -f2)
  cwd=; [ -n "$pid" ] && cwd=$(readlink /proc/$pid/cwd 2>/dev/null)
  echo "$d|$f|$cwd"
done
echo "##projects"
for d in /var/www/* /opt/* /srv/* /home/*/*; do
  [ -d "$d" ] || continue
  sz=$(timeout 30 du -sk "$d" 2>/dev/null | cut -f1)
  git=$([ -d "$d/.git" ] && echo 1 || echo 0)
  files=$(ls "$d" 2>/dev/null | head -40 | tr "\n" ",")
  bot=$(ls "$d/package.json" "$d/requirements.txt" "$d/pyproject.toml" 2>/dev/null | xargs grep -lE "aiogram|telegraf|node-telegram-bot-api|python-telegram-bot|discord|grammy" 2>/dev/null | head -1)
  echo "$d|$sz|$git|${bot:+1}|$files"
done
echo "##end"
'"###;

#[derive(Serialize, Debug, Default, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Site {
    pub names: Vec<String>,
    pub listen: Vec<String>,
    pub root: Option<String>,
    pub proxy: Option<String>,
    pub ssl: bool,
    pub size_kb: Option<u64>,
    /// Процесс, который слушает порт из proxy_pass.
    pub backend: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Container {
    pub name: String,
    pub image: String,
    pub status: String,
    pub size: String,
    pub ports: String,
    /// Папка compose-проекта, если контейнер запущен через docker compose.
    pub workdir: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Service {
    pub name: String,
    /// "systemd" или "pm2"
    pub source: &'static str,
    pub active: String,
    pub workdir: Option<String>,
    pub exec: Option<String>,
    pub mem_mb: Option<u64>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub path: String,
    pub size_kb: u64,
    pub git: bool,
    pub kinds: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PortInfo {
    pub port: String,
    pub process: String,
    /// Рабочая папка процесса: по ней порт связывается с проектом.
    pub cwd: Option<String>,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Inventory {
    pub sites: Vec<Site>,
    pub containers: Vec<Container>,
    pub services: Vec<Service>,
    pub projects: Vec<Project>,
    pub ports: Vec<PortInfo>,
}

fn sections(out: &str) -> std::collections::HashMap<&str, Vec<&str>> {
    let mut map: std::collections::HashMap<&str, Vec<&str>> = std::collections::HashMap::new();
    let mut cur: Option<&str> = None;
    for line in out.lines() {
        if let Some(name) = line.strip_prefix("##") {
            cur = Some(name.trim());
            map.entry(name.trim()).or_default();
        } else if let Some(c) = cur {
            map.entry(c).or_default().push(line);
        }
    }
    map
}

pub fn parse_nginx(text: &str) -> Vec<Site> {
    let mut sites = Vec::new();
    let mut depth = 0i32;
    let mut cur: Option<Site> = None;
    let mut server_depth = 0i32;
    for raw in text.lines() {
        let line = raw.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        let starts_server = cur.is_none() && (line == "server {" || line.starts_with("server {") || line == "server{");
        if starts_server {
            cur = Some(Site::default());
            server_depth = depth + 1;
        } else if let Some(site) = cur.as_mut() {
            for directive in line.split(['{', '}', ';']) {
                let directive = directive.trim();
                let mut it = directive.splitn(2, char::is_whitespace);
                let key = it.next().unwrap_or("");
                let val = it.next().unwrap_or("").trim();
                match key {
                    "server_name" => site.names.extend(val.split_whitespace().filter(|n| *n != "_").map(str::to_string)),
                    "listen" => {
                        let l = val.split_whitespace().next().unwrap_or("").to_string();
                        if val.contains("ssl") || l.ends_with(":443") || l == "443" {
                            site.ssl = true;
                        }
                        if !l.is_empty() {
                            site.listen.push(l);
                        }
                    }
                    "root" if site.root.is_none() => site.root = Some(val.trim_matches('"').to_string()),
                    "proxy_pass" if site.proxy.is_none() => site.proxy = Some(val.to_string()),
                    "ssl_certificate" => site.ssl = true,
                    _ => {}
                }
            }
        }
        for c in line.chars() {
            match c {
                '{' => depth += 1,
                '}' => depth -= 1,
                _ => {}
            }
        }
        if cur.is_some() && depth < server_depth {
            if let Some(s) = cur.take() {
                if !s.names.is_empty() || s.root.is_some() || s.proxy.is_some() {
                    sites.push(s);
                }
            }
        }
    }
    sites
}

fn parse_kinds(files: &str, bot: bool) -> Vec<String> {
    let has = |n: &str| files.split(',').any(|f| f == n);
    let mut k = Vec::new();
    if has("package.json") {
        k.push("Node.js");
    }
    if has("requirements.txt") || has("pyproject.toml") || has("manage.py") {
        k.push("Python");
    }
    if has("go.mod") {
        k.push("Go");
    }
    if has("composer.json") || has("index.php") || has("wp-config.php") {
        k.push("PHP");
    }
    if has("Cargo.toml") {
        k.push("Rust");
    }
    if has("Dockerfile") || has("docker-compose.yml") || has("compose.yaml") || has("docker-compose.yaml") || has("compose.yml") {
        k.push("Docker");
    }
    if has("index.html") && k.is_empty() {
        k.push("Статический сайт");
    }
    let mut out: Vec<String> = k.into_iter().map(str::to_string).collect();
    if bot {
        out.insert(0, "Бот".into());
    }
    out
}

fn port_of(addr: &str) -> &str {
    addr.rsplit(':').next().unwrap_or("")
}

fn proxy_port(proxy: &str) -> Option<String> {
    let rest = proxy.split("://").nth(1).unwrap_or(proxy);
    let hostport = rest.split('/').next()?;
    let p = hostport.rsplit(':').next()?;
    p.chars().all(|c| c.is_ascii_digit()).then(|| p.to_string()).filter(|p| !p.is_empty())
}

fn process_name(raw: &str) -> String {
    // users:(("node",pid=123,fd=20))
    raw.split('"').nth(1).unwrap_or(raw).to_string()
}

pub fn parse_inventory(out: &str) -> Inventory {
    let sec = sections(out);
    let get = |k: &str| sec.get(k).cloned().unwrap_or_default();

    let ports: Vec<PortInfo> = get("ports")
        .iter()
        .filter_map(|l| {
            let mut p = l.splitn(3, '|');
            let addr = p.next()?;
            let proc = p.next().unwrap_or("");
            let cwd = p.next().map(str::trim).filter(|w| w.starts_with('/') && *w != "/").map(String::from);
            Some(PortInfo { port: addr.trim().to_string(), process: process_name(proc), cwd })
        })
        .collect();

    let mut projects: Vec<Project> = get("projects")
        .iter()
        .filter_map(|l| {
            let mut p = l.splitn(5, '|');
            let path = p.next()?.to_string();
            let size_kb = p.next()?.trim().parse().unwrap_or(0);
            let git = p.next()? == "1";
            let bot = p.next()? == "1";
            let files = p.next().unwrap_or("");
            Some(Project { path, size_kb, git, kinds: parse_kinds(files, bot) })
        })
        .collect();
    projects.sort_by(|a, b| b.size_kb.cmp(&a.size_kb));

    let nginx_text = get("nginx").join("\n");
    let mut sites = parse_nginx(&nginx_text);
    for s in &mut sites {
        if let Some(root) = &s.root {
            s.size_kb = projects.iter().filter(|p| root == &p.path || root.starts_with(&format!("{}/", p.path))).map(|p| p.size_kb).next();
        }
        if let Some(port) = s.proxy.as_deref().and_then(proxy_port) {
            s.backend = ports.iter().find(|p| port_of(&p.port) == port).map(|p| format!("{} (порт {port})", p.process));
        }
    }

    let containers = get("docker")
        .iter()
        .filter_map(|l| {
            let mut p = l.splitn(6, '|');
            let name = p.next()?.to_string();
            let image = p.next()?.to_string();
            let status = p.next()?.to_string();
            let size = p.next().unwrap_or("").to_string();
            let ports = p.next().unwrap_or("").trim().to_string();
            let workdir = p.next().map(str::trim).filter(|w| w.starts_with('/')).map(String::from);
            Some(Container { name, image, status, size, ports, workdir })
        })
        .collect();

    let mut services: Vec<Service> = get("services")
        .iter()
        .filter_map(|l| {
            let mut p = l.splitn(4, '|');
            let name = p.next()?.to_string();
            let active = p.next()?.trim().to_string();
            let wd = p.next().unwrap_or("").trim();
            let ex = p.next().unwrap_or("").trim();
            Some(Service {
                name,
                source: "systemd",
                active,
                workdir: (!wd.is_empty()).then(|| wd.to_string()),
                exec: (!ex.is_empty()).then(|| ex.to_string()),
                mem_mb: None,
            })
        })
        .collect();
    let pm2_text = get("pm2").join("\n");
    if let Ok(serde_json::Value::Array(list)) = serde_json::from_str::<serde_json::Value>(pm2_text.trim()) {
        for a in list {
            let name = a["name"].as_str().unwrap_or("?").to_string();
            services.push(Service {
                name,
                source: "pm2",
                active: a["pm2_env"]["status"].as_str().unwrap_or("").to_string(),
                workdir: a["pm2_env"]["pm_cwd"].as_str().map(str::to_string),
                exec: a["pm2_env"]["pm_exec_path"].as_str().map(str::to_string),
                mem_mb: a["monit"]["memory"].as_u64().map(|b| b / 1024 / 1024),
            });
        }
    }

    Inventory { sites, containers, services, projects, ports }
}

// ---------- Действия, логи, здоровье ----------

/// Имя службы или контейнера попадает в команду: только безопасные символы.
pub fn check_name(name: &str) -> AppResult<()> {
    let ok = !name.is_empty() && name.len() < 120 && !name.starts_with('-') && name.chars().all(|c| c.is_ascii_alphanumeric() || "._@-".contains(c));
    if ok { Ok(()) } else { Err(AppError::Invalid("Имя указано неверно: допустимы буквы, цифры и . _ @ -".into())) }
}

fn check_kind(kind: &str) -> AppResult<()> {
    if ["systemd", "pm2", "docker"].contains(&kind) { Ok(()) } else { Err(AppError::Invalid("Неизвестный тип службы".into())) }
}

const SUDO: &str = r#"if [ "$(id -u)" = 0 ]; then S=; else S="sudo -n"; fi; "#;

/// Команда перезапуска, остановки или запуска. После неё печатаем состояние.
pub fn service_cmd(kind: &str, name: &str, action: &str) -> AppResult<String> {
    check_kind(kind)?;
    check_name(name)?;
    if !["restart", "stop", "start"].contains(&action) {
        return Err(AppError::Invalid("Неизвестное действие".into()));
    }
    Ok(match kind {
        "systemd" => format!("{SUDO}$S systemctl {action} {name} 2>&1; sleep 1; echo \"состояние: $(systemctl is-active {name} 2>&1)\""),
        "docker" => format!("{SUDO}$S docker {action} {name} 2>&1; sleep 1; echo \"состояние: $($S docker inspect -f '{{{{.State.Status}}}}' {name} 2>&1)\""),
        _ => format!("pm2 {action} {name} 2>&1 | tail -n 12"),
    })
}

/// Последние строки журнала службы или контейнера.
pub fn logs_cmd(kind: &str, name: &str, lines: u32) -> AppResult<String> {
    check_kind(kind)?;
    check_name(name)?;
    let n = lines.clamp(10, 500);
    Ok(match kind {
        "systemd" => format!("{SUDO}$S journalctl -u {name} -n {n} --no-pager 2>&1"),
        "docker" => format!("{SUDO}$S docker logs --tail {n} {name} 2>&1"),
        _ => format!("pm2 logs {name} --lines {n} --nostream 2>&1"),
    })
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SiteHealth {
    pub domain: String,
    /// HTTP-код ответа сайта (проверка с самого сервера через nginx).
    pub code: Option<u16>,
    /// Дата окончания сертификата в формате openssl, например «Mar 10 12:00:00 2027 GMT».
    pub cert_end: Option<String>,
}

fn check_domain(d: &str) -> bool {
    !d.is_empty() && d.len() < 200 && d.contains('.') && !d.starts_with(['-', '.']) && d.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

pub fn health_script(domains: &[String]) -> String {
    let list: Vec<&str> = domains.iter().map(String::as_str).filter(|d| check_domain(d)).take(30).collect();
    format!(
        r#"for d in {}; do
  code=$(curl -sk -o /dev/null -m 8 -w '%{{http_code}}' --resolve "$d:443:127.0.0.1" "https://$d/" 2>/dev/null)
  case "$code" in ""|000) code=$(curl -s -o /dev/null -m 8 -w '%{{http_code}}' --resolve "$d:80:127.0.0.1" "http://$d/" 2>/dev/null);; esac
  end=$(echo | timeout 8 openssl s_client -servername "$d" -connect 127.0.0.1:443 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  echo "$d|$code|$end"
done"#,
        list.join(" ")
    )
}

pub fn parse_health(out: &str) -> Vec<SiteHealth> {
    out.lines()
        .filter_map(|l| {
            let mut p = l.splitn(3, '|');
            let domain = p.next()?.trim().to_string();
            if domain.is_empty() {
                return None;
            }
            let code = p.next().and_then(|c| c.trim().parse::<u16>().ok()).filter(|c| *c != 0);
            let cert_end = p.next().map(str::trim).filter(|e| !e.is_empty()).map(String::from);
            Some(SiteHealth { domain, code, cert_end })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn du_is_parsed_and_path_checked() {
        let e = parse_du("5120\t/var\n4096\t/var/lib\n1024\t/var/log\n");
        assert_eq!(e[1], DiskEntry { path: "/var/lib".into(), size_kb: 4096 });
        assert!(check_path("/var/lib").is_ok());
        assert!(check_path("/var; rm -rf /").is_err());
        assert!(check_path("/a/../b").is_err());
        assert!(check_path("relative").is_err());
    }

    #[test]
    fn nginx_sites_are_parsed() {
        let cfg = "server {\n listen 80;\n server_name a.example.com www.a.example.com;\n root /var/www/a/public;\n}\nserver {\n listen 443 ssl;\n server_name api.example.com;\n location / {\n  proxy_pass http://127.0.0.1:3000;\n }\n}\n# server { commented }\n";
        let s = parse_nginx(cfg);
        assert_eq!(s.len(), 2);
        assert_eq!(s[0].names, vec!["a.example.com", "www.a.example.com"]);
        assert_eq!(s[0].root.as_deref(), Some("/var/www/a/public"));
        assert!(!s[0].ssl);
        assert!(s[1].ssl);
        assert_eq!(s[1].proxy.as_deref(), Some("http://127.0.0.1:3000"));
    }

    #[test]
    fn inventory_links_sites_projects_and_ports() {
        let out = "##nginx\nserver {\n server_name site.ru;\n root /var/www/site/dist;\n}\nserver {\n server_name bot.ru;\n location / { proxy_pass http://127.0.0.1:8080; }\n}\n##docker\nweb|nginx:1|Up 2 hours|1.2kB (virtual 140MB)\n##services\nmybot.service|active|/opt/mybot|/usr/bin/python3 main.py\n##pm2\n[{\"name\":\"api\",\"pm2_env\":{\"status\":\"online\",\"pm_cwd\":\"/opt/api\"},\"monit\":{\"memory\":104857600}}]\n##ports\n0.0.0.0:8080|users:((\"node\",pid=5,fd=3))\n##projects\n/var/www/site|20480|1||index.html,\n/opt/mybot|1024|0|1|requirements.txt,main.py,\n##end\n";
        let inv = parse_inventory(out);
        assert_eq!(inv.sites[0].size_kb, Some(20480));
        assert_eq!(inv.sites[1].backend.as_deref(), Some("node (порт 8080)"));
        assert_eq!(inv.containers[0].name, "web");
        assert_eq!(inv.services.len(), 2);
        assert_eq!(inv.services[1].mem_mb, Some(100));
        assert_eq!(inv.projects[0].path, "/var/www/site");
        assert_eq!(inv.projects[0].kinds, vec!["Статический сайт"]);
        assert_eq!(inv.projects[1].kinds, vec!["Бот", "Python"]);
    }
    #[test]
    fn names_and_commands_are_checked() {
        assert!(check_name("my-bot.service").is_ok());
        assert!(check_name("a; rm -rf /").is_err());
        assert!(check_name("-rf").is_err());
        assert!(service_cmd("systemd", "nginx", "restart").unwrap().contains("systemctl restart nginx"));
        assert!(service_cmd("docker", "web", "stop").unwrap().contains("docker stop web"));
        assert!(service_cmd("docker", "web", "rm").is_err());
        assert!(service_cmd("cron", "web", "stop").is_err());
        assert!(logs_cmd("pm2", "api", 99999).unwrap().contains("--lines 500"));
        assert!(logs_cmd("systemd", "x y", 50).is_err());
    }

    #[test]
    fn health_is_parsed_and_domains_filtered() {
        let h = parse_health("a.ru|200|Mar 10 12:00:00 2027 GMT\nb.ru|000|\nc.ru||\n");
        assert_eq!(h[0], SiteHealth { domain: "a.ru".into(), code: Some(200), cert_end: Some("Mar 10 12:00:00 2027 GMT".into()) });
        assert_eq!(h[1].code, None);
        assert_eq!(h[1].cert_end, None);
        let s = health_script(&["ok.ru".into(), "x;rm -rf".into(), "*.bad.ru".into()]);
        assert!(s.contains("ok.ru") && !s.contains("rm -rf") && !s.contains("*.bad"));
    }
}

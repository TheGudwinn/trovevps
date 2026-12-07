//! Разбор `~/.ssh/config`: из блоков Host получаем кандидатов на импорт серверов.

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub alias: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub identity_file: Option<String>,
    /// Первый узел из ProxyJump (имя или адрес), если задан.
    pub proxy_jump: Option<String>,
}

fn split_kv(line: &str) -> Option<(String, String)> {
    let line = line.trim();
    if line.is_empty() || line.starts_with('#') {
        return None;
    }
    let (k, v) = match line.find(|c: char| c.is_whitespace() || c == '=') {
        Some(i) => (&line[..i], line[i..].trim_start_matches(|c: char| c.is_whitespace() || c == '=')),
        None => return None,
    };
    Some((k.to_lowercase(), v.trim().trim_matches('"').to_string()))
}

/// Блоки с шаблонами (`*`, `?`, `!`) и без HostName пропускаются, как и `Match`.
pub fn parse(text: &str) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = Vec::new();
    let mut current: Vec<Candidate> = Vec::new();
    let mut in_match = false;
    let flush = |current: &mut Vec<Candidate>, out: &mut Vec<Candidate>| {
        out.extend(current.drain(..).filter(|c| !c.host.is_empty()));
    };
    for line in text.lines() {
        let Some((k, v)) = split_kv(line) else { continue };
        match k.as_str() {
            "host" => {
                flush(&mut current, &mut out);
                in_match = false;
                current = v
                    .split_whitespace()
                    .filter(|a| !a.contains(['*', '?', '!']))
                    .map(|a| Candidate { alias: a.to_string(), port: 22, ..Default::default() })
                    .collect();
            }
            "match" => {
                flush(&mut current, &mut out);
                in_match = true;
            }
            _ if in_match => {}
            "hostname" => current.iter_mut().for_each(|c| c.host = v.clone()),
            "user" => current.iter_mut().for_each(|c| c.user = v.clone()),
            "port" => {
                if let Ok(p) = v.parse::<u16>() {
                    current.iter_mut().for_each(|c| c.port = p);
                }
            }
            "proxyjump" => {
                let first = v.split(',').next().unwrap_or("").trim();
                let first = first.rsplit('@').next().unwrap_or(first);
                let first = first.split(':').next().unwrap_or(first).to_string();
                if !first.is_empty() && !first.eq_ignore_ascii_case("none") {
                    current.iter_mut().for_each(|c| c.proxy_jump = Some(first.clone()));
                }
            }
            "identityfile" => current.iter_mut().for_each(|c| {
                if c.identity_file.is_none() {
                    c.identity_file = Some(v.clone());
                }
            }),
            _ => {}
        }
    }
    flush(&mut current, &mut out);
    out
}

/// Раскрывает `~` в пути ключа.
pub fn expand_home(path: &str, home: &str) -> String {
    match path.strip_prefix("~/").or_else(|| path.strip_prefix("~\\")) {
        Some(rest) => format!("{}/{}", home.trim_end_matches(['/', '\\']), rest),
        None => path.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_blocks_and_skips_wildcards() {
        let cfg = "# comment\nHost web\n  HostName 1.2.3.4\n  User deploy\n  Port 2222\n  IdentityFile ~/.ssh/id_ed25519\n\nHost *\n  ServerAliveInterval 60\n\nHost a b\n  HostName=5.6.7.8\n\nMatch host x\n  User root\n\nHost nohost\n  User u\n";
        let c = parse(cfg);
        assert_eq!(c.len(), 3);
        assert_eq!(c[0], Candidate { alias: "web".into(), host: "1.2.3.4".into(), port: 2222, user: "deploy".into(), identity_file: Some("~/.ssh/id_ed25519".into()), proxy_jump: None });
        assert_eq!(c[1].alias, "a");
        assert_eq!(c[2].alias, "b");
        assert_eq!(c[2].host, "5.6.7.8");
        assert_eq!(c[2].port, 22);
    }

    #[test]
    fn reads_proxy_jump() {
        let c = parse("Host inner
  HostName 10.0.0.5
  ProxyJump me@bastion:2200,other
");
        assert_eq!(c[0].proxy_jump.as_deref(), Some("bastion"));
    }

    #[test]
    fn expands_tilde() {
        assert_eq!(expand_home("~/.ssh/k", "C:\\Users\\me"), "C:\\Users\\me/.ssh/k");
        assert_eq!(expand_home("/abs/k", "C:\\x"), "/abs/k");
    }
}

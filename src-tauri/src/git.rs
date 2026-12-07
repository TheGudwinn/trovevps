//! Git на сервере: поиск репозиториев и выгрузка их в `.bundle` (все ветки и теги в одном файле).

use serde::Serialize;

use crate::archive::quote;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Repo {
    pub path: String,
    pub branch: String,
    /// Число изменённых файлов, которых нет в коммитах (в bundle они не попадут).
    pub dirty: u32,
    pub last_commit: String,
    pub remote: String,
}

/// Папки по умолчанию, где обычно лежат проекты.
pub const DEFAULT_ROOTS: &[&str] = &["/var/www", "/opt", "/srv", "/home", "/root"];

pub fn check_roots(roots: &[String]) -> AppResult<()> {
    if roots.is_empty() {
        return Err(AppError::Invalid("Укажите хотя бы одну папку для поиска.".into()));
    }
    for r in roots {
        if !r.starts_with('/') || r.chars().any(|c| c.is_control()) {
            return Err(AppError::Invalid(format!("Путь «{r}» должен быть абсолютным.")));
        }
    }
    Ok(())
}

/// Скрипт поиска: выводит по строке на репозиторий, поля через табуляцию.
pub fn scan_command(roots: &[String]) -> String {
    let roots = roots.iter().map(|r| quote(r)).collect::<Vec<_>>().join(" ");
    format!(
        "G='git -c safe.directory=*'; \
         find {roots} -maxdepth 5 \\( -name node_modules -o -name .cache -o -name vendor \\) -prune -o -name .git -type d -print 2>/dev/null | sort | \
         while read -r g; do r=$(dirname \"$g\"); \
           printf '%s\\t%s\\t%s\\t%s\\t%s\\n' \"$r\" \
             \"$($G -C \"$r\" rev-parse --abbrev-ref HEAD 2>/dev/null)\" \
             \"$($G -C \"$r\" status --porcelain 2>/dev/null | wc -l)\" \
             \"$($G -C \"$r\" log -1 --format=%cI 2>/dev/null)\" \
             \"$($G -C \"$r\" remote get-url origin 2>/dev/null)\"; \
         done; true"
    )
}

pub fn parse_scan(out: &str) -> Vec<Repo> {
    out.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split('\t').collect();
            if f.len() < 5 || !f[0].starts_with('/') {
                return None;
            }
            Some(Repo {
                path: f[0].to_string(),
                branch: f[1].trim().to_string(),
                dirty: f[2].trim().parse().unwrap_or(0),
                last_commit: f[3].trim().to_string(),
                remote: f[4].trim().to_string(),
            })
        })
        .collect()
}

pub fn bundle_command(repo: &str) -> String {
    format!("git -c safe.directory='*' -C {} bundle create - --all", quote(repo))
}

/// Имя файла bundle: последняя папка пути плюс дата.
pub fn bundle_file_name(repo: &str, stamp: &str) -> String {
    let base = crate::sftp::base_name(repo);
    format!("{}-{}.bundle", crate::sftp::sanitize_local(base), stamp)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_scan_lines() {
        let out = "/var/www/site\tmain\t3\t2026-12-01T10:00:00+00:00\tgit@github.com:a/b.git\n\
                   garbage line\n\
                   /opt/tool\tHEAD\t0\t\t\n";
        let r = parse_scan(out);
        assert_eq!(r.len(), 2);
        assert_eq!(r[0].branch, "main");
        assert_eq!(r[0].dirty, 3);
        assert_eq!(r[1].remote, "");
    }

    #[test]
    fn commands_quote_paths() {
        let c = scan_command(&["/var/www".into(), "/my dir".into()]);
        assert!(c.contains("'/var/www' '/my dir'"));
        assert!(bundle_command("/a/it's").contains("'/a/it'\\''s'"));
        assert!(bundle_command("/a").ends_with("bundle create - --all"));
    }

    #[test]
    fn roots_are_validated() {
        assert!(check_roots(&[]).is_err());
        assert!(check_roots(&["rel".into()]).is_err());
        assert!(check_roots(&["/srv".into()]).is_ok());
    }

    #[test]
    fn bundle_names() {
        assert_eq!(bundle_file_name("/var/www/site/", "20261206-100000"), "site-20261206-100000.bundle");
    }
}

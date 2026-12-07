//! Секреты (приватные ключи, пароли) живут только в системном хранилище
//! (Windows Credential Manager). В базе лежит лишь `secret_ref`.

use keyring::Entry;

use crate::error::{AppError, AppResult};

const SERVICE: &str = "vps-desk";

fn entry(secret_ref: &str) -> AppResult<Entry> {
    Entry::new(SERVICE, secret_ref).map_err(|e| AppError::Secret(e.to_string()))
}

pub fn put(secret_ref: &str, value: &str) -> AppResult<()> {
    entry(secret_ref)?
        .set_password(value)
        .map_err(|e| AppError::Secret(e.to_string()))
}

pub fn get(secret_ref: &str) -> AppResult<Option<String>> {
    match entry(secret_ref)?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(AppError::Secret(e.to_string())),
    }
}

pub fn delete(secret_ref: &str) -> AppResult<()> {
    match entry(secret_ref)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Secret(e.to_string())),
    }
}

/// Новая случайная ссылка на секрет.
pub fn new_ref(prefix: &str) -> String {
    format!("{prefix}:{}", uuid::Uuid::new_v4())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Трогает настоящее хранилище ОС, поэтому по умолчанию отключён:
    /// `cargo test -- --ignored secrets`
    #[test]
    #[ignore]
    fn secret_roundtrip() {
        let r = new_ref("test");
        assert_eq!(get(&r).unwrap(), None);
        put(&r, "s3cret").unwrap();
        assert_eq!(get(&r).unwrap().as_deref(), Some("s3cret"));
        delete(&r).unwrap();
        assert_eq!(get(&r).unwrap(), None);
    }
}

use serde::Serialize;
use tauri::State;

use crate::db::{self, Db};
use crate::error::{AppError, AppResult};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: &'static str,
    pub schema_version: i64,
}

#[tauri::command]
pub fn app_info(db: State<'_, Db>) -> AppResult<AppInfo> {
    db.with(|c| {
        Ok(AppInfo {
            version: env!("CARGO_PKG_VERSION"),
            schema_version: db::schema_version(c)?,
        })
    })
}

/// Разрешённые ключи настроек: произвольные ключи с фронтенда не принимаем.
const SETTING_KEYS: &[&str] = &["accent", "sidebar_collapsed", "mode", "danger_guard", "danger_extra", "auto_reconnect", "ai_autorun"];

fn check_key(key: &str) -> AppResult<()> {
    if SETTING_KEYS.contains(&key) {
        Ok(())
    } else {
        Err(AppError::Invalid(format!("Неизвестная настройка «{key}»")))
    }
}

#[tauri::command]
pub fn settings_get(db: State<'_, Db>, key: String) -> AppResult<Option<String>> {
    check_key(&key)?;
    db.with(|c| db::setting_get(c, &key))
}

#[tauri::command]
pub fn settings_set(db: State<'_, Db>, key: String, value: String) -> AppResult<()> {
    check_key(&key)?;
    if value.len() > 4096 {
        return Err(AppError::Invalid("Значение настройки слишком длинное".into()));
    }
    db.with(|c| db::setting_set(c, &key, &value))
}

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::ai::{self, Msg, Settings, Turn};
use crate::db::{self, Db};
use crate::error::{AppError, AppResult};
use crate::secrets;

const KEY_REF: &str = "ai:api-key";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    pub provider: String,
    pub base_url: String,
    pub model: String,
    pub autorun: bool,
    pub has_key: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigInput {
    pub provider: String,
    pub base_url: String,
    pub model: String,
    pub autorun: bool,
    /// Новый ключ. Пустой или отсутствующий: оставить прежний.
    pub api_key: Option<String>,
}

fn load(db: &Db) -> AppResult<(Settings, bool)> {
    db.with(|c| {
        let provider = db::setting_get(c, "ai_provider")?.unwrap_or_else(|| "openai".into());
        let base = db::setting_get(c, "ai_base_url")?.filter(|s| !s.is_empty()).unwrap_or_else(|| ai::default_base(&provider).into());
        let model = db::setting_get(c, "ai_model")?.unwrap_or_default();
        let autorun = db::setting_get(c, "ai_autorun")?.as_deref() == Some("1");
        Ok((Settings { provider, base_url: base, model }, autorun))
    })
}

#[tauri::command]
pub fn ai_config_get(db: State<'_, Db>) -> AppResult<AiConfig> {
    let (s, autorun) = load(&db)?;
    let has_key = secrets::get(KEY_REF).ok().flatten().is_some_and(|k| !k.is_empty());
    Ok(AiConfig { provider: s.provider, base_url: s.base_url, model: s.model, autorun, has_key })
}

#[tauri::command]
pub fn ai_config_save(db: State<'_, Db>, input: AiConfigInput) -> AppResult<()> {
    if input.provider != "openai" && input.provider != "anthropic" {
        return Err(AppError::Invalid("Неизвестный тип провайдера".into()));
    }
    let base = input.base_url.trim();
    if !base.is_empty() {
        ai::check_base(base)?;
    }
    if input.model.len() > 200 || base.len() > 300 {
        return Err(AppError::Invalid("Слишком длинное значение".into()));
    }
    if let Some(k) = input.api_key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
        secrets::put(KEY_REF, k)?;
    }
    db.with(|c| {
        db::setting_set(c, "ai_provider", &input.provider)?;
        db::setting_set(c, "ai_base_url", base)?;
        db::setting_set(c, "ai_model", input.model.trim())?;
        db::setting_set(c, "ai_autorun", if input.autorun { "1" } else { "0" })
    })
}

#[tauri::command]
pub fn ai_key_clear() -> AppResult<()> {
    secrets::delete(KEY_REF)
}

/// Один шаг диалога. Команды на сервере здесь не выполняются: их запускает интерфейс.
/// `with_tools` выключен для проверки соединения.
#[tauri::command]
pub async fn ai_chat(db: State<'_, Db>, messages: Vec<Msg>, server_name: Option<String>, with_tools: bool, lang: Option<String>) -> AppResult<Turn> {
    let (s, _) = load(&db)?;
    if s.model.trim().is_empty() {
        return Err(AppError::Invalid("Укажите модель в настройках ИИ".into()));
    }
    let key = secrets::get(KEY_REF)?.unwrap_or_default();
    let local = s.base_url.starts_with("http://");
    if key.is_empty() && !local {
        return Err(AppError::Invalid("Добавьте API-ключ в настройках ИИ".into()));
    }
    if messages.len() > 80 {
        return Err(AppError::Invalid("Диалог слишком длинный, начните новый".into()));
    }
    let system = ai::system_prompt(server_name.as_deref(), lang.as_deref());
    ai::call(&s, &key, &system, &messages, with_tools && server_name.is_some()).await
}

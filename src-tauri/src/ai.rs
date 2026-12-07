//! ИИ-помощник: клиент к API провайдера. Ключ хранится в системном хранилище и во фронтенд не возвращается.
//! Поддержаны два протокола: OpenAI-совместимый (OpenAI, OpenRouter, DeepSeek, Groq, Ollama и другие) и Anthropic.
//! Команды на сервере выполняет не этот модуль: фронтенд показывает их пользователю и запускает после подтверждения.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::{AppError, AppResult};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    /// JSON-объект аргументов.
    pub args: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Msg {
    /// "user" | "assistant" | "tool"
    pub role: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub tool_calls: Vec<ToolCall>,
    #[serde(default)]
    pub tool_call_id: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub content: String,
    pub tool_calls: Vec<ToolCall>,
}

#[derive(Clone, Debug)]
pub struct Settings {
    pub provider: String,
    pub base_url: String,
    pub model: String,
}

pub fn default_base(provider: &str) -> &'static str {
    if provider == "anthropic" { "https://api.anthropic.com" } else { "https://api.openai.com/v1" }
}

/// Ключ уходит только на выбранный адрес: https, либо локальный сервер (Ollama и подобные).
pub fn check_base(base: &str) -> AppResult<()> {
    let local = ["http://localhost", "http://127.0.0.1", "http://[::1]"].iter().any(|p| base.starts_with(p));
    if base.starts_with("https://") || local {
        Ok(())
    } else {
        Err(AppError::Invalid("Адрес API должен начинаться с https:// (http:// разрешён только для localhost)".into()))
    }
}

pub fn endpoint(provider: &str, base: &str) -> String {
    let b = base.trim_end_matches('/');
    if provider == "anthropic" {
        if b.ends_with("/v1") { format!("{b}/messages") } else { format!("{b}/v1/messages") }
    } else {
        format!("{b}/chat/completions")
    }
}

fn tool_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "command": { "type": "string", "description": "Shell (sh) command to run on the server" },
            "reason": { "type": "string", "description": "Briefly, why this command is needed, in the user's language" }
        },
        "required": ["command", "reason"]
    })
}

const TOOL_NAME: &str = "run_command";
const TOOL_DESC: &str = "Run one command on the user's server over SSH and get its output. Prefer read-only commands. Anything that changes something is confirmed by the user.";

const PLAN_NAME: &str = "propose_plan";
const PLAN_DESC: &str = "Propose a multi-step change plan for the user to review as a whole. Use it when a task needs two or more commands that change the system. Each step has a command and, when the change can be undone, a rollback command. The user approves the plan, steps run in order and stop at the first failure; the user can roll back executed steps.";

fn plan_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "title": { "type": "string", "description": "Short name of the plan, in the user's language" },
            "steps": {
                "type": "array",
                "minItems": 1,
                "maxItems": 12,
                "items": {
                    "type": "object",
                    "properties": {
                        "title": { "type": "string", "description": "What this step does, in the user's language" },
                        "command": { "type": "string", "description": "Shell (sh) command for this step" },
                        "rollback": { "type": "string", "description": "Command that undoes this step. Empty if it cannot be undone" }
                    },
                    "required": ["title", "command"]
                }
            }
        },
        "required": ["title", "steps"]
    })
}

pub fn system_prompt(server: Option<&str>, lang: Option<&str>) -> String {
    if lang == Some("en") {
        let target = server.map(|s| format!("You are currently working with the server \"{s}\".")).unwrap_or_else(|| "No server is selected, commands cannot be run.".into());
        return format!(
            "You are a Linux server administration assistant inside the TroveVPS app. {target} \n             Reply in English, briefly and to the point. First investigate with read-only commands, then suggest changes. \n             Explain in plain words, before running, any command that changes the system, deletes data, restarts services or touches the network and SSH: the user will confirm it. \n             Do not ask for passwords or keys and do not print the contents of secrets. One command at a time, no interactive programs. \n             When a task needs two or more commands that change the system, propose them as one plan with propose_plan and give each step a rollback command where the change can be undone. \n             Some tool results may contain Russian text (for example \"Код выхода\" means \"Exit code\"): that is normal, still reply in English."
        );
    }
    let target = server.map(|s| format!("Сейчас ты работаешь с сервером «{s}».")).unwrap_or_else(|| "Сервер не выбран, команды выполнять нельзя.".into());
    format!(
        "Ты помощник по администрированию Linux-серверов в приложении TroveVPS. {target} \
         Отвечай по-русски, коротко и по делу. Сначала разбирайся командами только для чтения, потом предлагай изменения. \
         Любую команду, которая меняет систему, удаляет данные, перезапускает службы или трогает сеть и SSH, объясни простыми словами до запуска: пользователь подтвердит её сам. \
         Не проси пароли и ключи, не выводи содержимое секретов. Одна команда за раз, без интерактивных программ. \
         Если задача требует двух и более команд, меняющих систему, предложи их одним планом через propose_plan и для каждого шага, который можно отменить, укажи команду отката."
    )
}

pub fn build_request(provider: &str, model: &str, system: &str, msgs: &[Msg], with_tools: bool) -> Value {
    if provider == "anthropic" {
        let messages: Vec<Value> = msgs
            .iter()
            .map(|m| match m.role.as_str() {
                "assistant" => {
                    let mut blocks: Vec<Value> = vec![];
                    if !m.content.is_empty() {
                        blocks.push(json!({"type": "text", "text": m.content}));
                    }
                    for c in &m.tool_calls {
                        blocks.push(json!({"type": "tool_use", "id": c.id, "name": c.name, "input": c.args}));
                    }
                    json!({"role": "assistant", "content": blocks})
                }
                "tool" => json!({"role": "user", "content": [{"type": "tool_result", "tool_use_id": m.tool_call_id, "content": m.content}]}),
                _ => json!({"role": "user", "content": m.content}),
            })
            .collect();
        let mut body = json!({"model": model, "max_tokens": 2048, "system": system, "messages": messages});
        if with_tools {
            body["tools"] = json!([
                {"name": TOOL_NAME, "description": TOOL_DESC, "input_schema": tool_schema()},
                {"name": PLAN_NAME, "description": PLAN_DESC, "input_schema": plan_schema()}
            ]);
        }
        body
    } else {
        let mut messages: Vec<Value> = vec![json!({"role": "system", "content": system})];
        for m in msgs {
            messages.push(match m.role.as_str() {
                "assistant" => {
                    let mut v = json!({"role": "assistant", "content": m.content});
                    if !m.tool_calls.is_empty() {
                        v["tool_calls"] = Value::Array(
                            m.tool_calls
                                .iter()
                                .map(|c| json!({"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.args.to_string()}}))
                                .collect(),
                        );
                    }
                    v
                }
                "tool" => json!({"role": "tool", "tool_call_id": m.tool_call_id, "content": m.content}),
                _ => json!({"role": "user", "content": m.content}),
            });
        }
        let mut body = json!({"model": model, "messages": messages});
        if with_tools {
            body["tools"] = json!([
                {"type": "function", "function": {"name": TOOL_NAME, "description": TOOL_DESC, "parameters": tool_schema()}},
                {"type": "function", "function": {"name": PLAN_NAME, "description": PLAN_DESC, "parameters": plan_schema()}}
            ]);
        }
        body
    }
}

pub fn parse_response(provider: &str, v: &Value) -> AppResult<Turn> {
    let bad = || AppError::Internal("Провайдер вернул ответ в неожиданном формате".into());
    if provider == "anthropic" {
        let blocks = v["content"].as_array().ok_or_else(bad)?;
        let mut turn = Turn { content: String::new(), tool_calls: vec![] };
        for b in blocks {
            match b["type"].as_str() {
                Some("text") => turn.content.push_str(b["text"].as_str().unwrap_or("")),
                Some("tool_use") => turn.tool_calls.push(ToolCall {
                    id: b["id"].as_str().unwrap_or("").into(),
                    name: b["name"].as_str().unwrap_or("").into(),
                    args: b["input"].clone(),
                }),
                _ => {}
            }
        }
        Ok(turn)
    } else {
        let m = &v["choices"][0]["message"];
        if m.is_null() {
            return Err(bad());
        }
        let calls = m["tool_calls"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|c| ToolCall {
                        id: c["id"].as_str().unwrap_or("").into(),
                        name: c["function"]["name"].as_str().unwrap_or("").into(),
                        args: serde_json::from_str(c["function"]["arguments"].as_str().unwrap_or("{}")).unwrap_or(Value::Null),
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(Turn { content: m["content"].as_str().unwrap_or("").to_string(), tool_calls: calls })
    }
}

fn api_error(status: u16, body: &Value) -> AppError {
    let detail = body["error"]["message"].as_str().or_else(|| body["error"].as_str()).or_else(|| body["message"].as_str()).unwrap_or("");
    let hint = match status {
        401 | 403 => "Провайдер не принял ключ: проверьте ключ и права доступа.",
        404 => "Адрес или модель не найдены: проверьте адрес API и название модели.",
        429 => "Лимит запросов или кончились деньги на счёте провайдера.",
        _ => "Провайдер вернул ошибку.",
    };
    let detail: String = detail.chars().take(300).collect();
    AppError::Internal(format!("{hint} (код {status}){}", if detail.is_empty() { String::new() } else { format!(": {detail}") }))
}

pub async fn call(s: &Settings, key: &str, system: &str, msgs: &[Msg], with_tools: bool) -> AppResult<Turn> {
    check_base(&s.base_url)?;
    let body = build_request(&s.provider, &s.model, system, msgs, with_tools);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| AppError::Internal(e.to_string()))?;
    let mut req = client.post(endpoint(&s.provider, &s.base_url)).json(&body);
    req = if s.provider == "anthropic" {
        req.header("x-api-key", key).header("anthropic-version", "2023-06-01")
    } else if key.is_empty() {
        req
    } else {
        req.bearer_auth(key)
    };
    let resp = req.send().await.map_err(|e| {
        if e.is_timeout() {
            AppError::Internal("Провайдер не ответил за 2 минуты".into())
        } else {
            AppError::Internal("Не удалось связаться с провайдером: проверьте адрес API и интернет".into())
        }
    })?;
    let status = resp.status().as_u16();
    let v: Value = resp.json().await.unwrap_or(Value::Null);
    if !(200..300).contains(&status) {
        return Err(api_error(status, &v));
    }
    parse_response(&s.provider, &v)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conv() -> Vec<Msg> {
        vec![
            Msg { role: "user".into(), content: "что с диском?".into(), tool_calls: vec![], tool_call_id: None },
            Msg {
                role: "assistant".into(),
                content: "Посмотрю".into(),
                tool_calls: vec![ToolCall { id: "c1".into(), name: "run_command".into(), args: json!({"command": "df -h", "reason": "диск"}) }],
                tool_call_id: None,
            },
            Msg { role: "tool".into(), content: "/dev/sda 50%".into(), tool_calls: vec![], tool_call_id: Some("c1".into()) },
        ]
    }

    #[test]
    fn openai_request_shape() {
        let b = build_request("openai", "gpt-x", "sys", &conv(), true);
        assert_eq!(b["messages"][0]["role"], "system");
        assert_eq!(b["messages"][2]["tool_calls"][0]["function"]["arguments"], "{\"command\":\"df -h\",\"reason\":\"диск\"}");
        assert_eq!(b["messages"][3]["tool_call_id"], "c1");
        assert_eq!(b["tools"][0]["function"]["name"], "run_command");
        assert_eq!(b["tools"][1]["function"]["name"], "propose_plan");
        assert_eq!(b["tools"][1]["function"]["parameters"]["required"][1], "steps");
    }

    #[test]
    fn anthropic_request_shape() {
        let b = build_request("anthropic", "m", "sys", &conv(), true);
        assert_eq!(b["system"], "sys");
        assert_eq!(b["messages"][1]["content"][1]["type"], "tool_use");
        assert_eq!(b["messages"][2]["content"][0]["type"], "tool_result");
        assert_eq!(b["tools"][0]["input_schema"]["required"][0], "command");
    }

    #[test]
    fn parses_both_protocols() {
        let o = json!({"choices": [{"message": {"content": "ок", "tool_calls": [{"id": "x", "function": {"name": "run_command", "arguments": "{\"command\":\"ls\"}"}}]}}]});
        let t = parse_response("openai", &o).unwrap();
        assert_eq!(t.content, "ок");
        assert_eq!(t.tool_calls[0].args["command"], "ls");
        let a = json!({"content": [{"type": "text", "text": "привет"}, {"type": "tool_use", "id": "y", "name": "run_command", "input": {"command": "uptime"}}]});
        let t = parse_response("anthropic", &a).unwrap();
        assert_eq!(t.content, "привет");
        assert_eq!(t.tool_calls[0].id, "y");
        assert!(parse_response("openai", &json!({})).is_err());
    }

    #[test]
    fn endpoints_and_base_checks() {
        assert_eq!(endpoint("openai", "https://api.deepseek.com/v1/"), "https://api.deepseek.com/v1/chat/completions");
        assert_eq!(endpoint("anthropic", "https://api.anthropic.com"), "https://api.anthropic.com/v1/messages");
        assert!(check_base("http://localhost:11434/v1").is_ok());
        assert!(check_base("http://evil.example.com/v1").is_err());
    }
}

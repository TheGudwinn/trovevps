import { invoke } from "@tauri-apps/api/core";
import { currentLang, t } from "../i18n";

export type AiProvider = "openai" | "anthropic";

export interface AiConfig {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  autorun: boolean;
  hasKey: boolean;
}

export interface AiConfigInput {
  provider: AiProvider;
  baseUrl: string;
  model: string;
  autorun: boolean;
  /** Новый ключ. Пусто: оставить прежний. */
  apiKey?: string;
}

export interface AiToolCall {
  id: string;
  name: string;
  args: { command?: string; reason?: string; title?: string; steps?: unknown };
}

export interface AiMsg {
  role: "user" | "assistant" | "tool";
  content: string;
  toolCalls?: AiToolCall[];
  toolCallId?: string;
}

export interface AiTurn {
  content: string;
  toolCalls: AiToolCall[];
}

/** Готовые адреса популярных провайдеров. Все, кроме Anthropic, говорят на протоколе OpenAI. */
export const AI_PRESETS: { id: string; label: string; provider: AiProvider; baseUrl: string; model: string; keyUrl?: string }[] = [
  { id: "openai", label: "OpenAI", provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { id: "anthropic", label: "Anthropic (Claude)", provider: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-sonnet-4-5" },
  { id: "openrouter", label: "OpenRouter", provider: "openai", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" },
  { id: "deepseek", label: "DeepSeek", provider: "openai", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { id: "groq", label: "Groq", provider: "openai", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  { id: "ollama", get label() { return t("Ollama (локально)"); }, provider: "openai", baseUrl: "http://localhost:11434/v1", model: "qwen2.5:7b" },
  { id: "custom", get label() { return t("Другой (OpenAI-совместимый)"); }, provider: "openai", baseUrl: "", model: "" },
];

export const aiApi = {
  getConfig: () => invoke<AiConfig>("ai_config_get"),
  saveConfig: (input: AiConfigInput) => invoke<void>("ai_config_save", { input }),
  clearKey: () => invoke<void>("ai_key_clear"),
  chat: (messages: AiMsg[], serverName: string | null, withTools: boolean) =>
    invoke<AiTurn>("ai_chat", { messages, serverName, withTools, lang: currentLang() }),
};

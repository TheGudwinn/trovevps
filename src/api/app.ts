import { invoke } from "@tauri-apps/api/core";
import { tx } from "../i18n";

export interface AppInfo {
  version: string;
  schemaVersion: number;
}

/** Ошибка из Rust: { code, message } с текстом для человека. */
export interface AppError {
  code: string;
  message: string;
}

export function errorMessage(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return tx(String((e as AppError).message));
  return tx(String(e));
}

export const appApi = {
  info: () => invoke<AppInfo>("app_info"),
  getSetting: (key: string) => invoke<string | null>("settings_get", { key }),
  setSetting: (key: string, value: string) => invoke<void>("settings_set", { key, value }),
};

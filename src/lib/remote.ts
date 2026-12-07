import { toolsApi } from "../api/tools";

export interface RunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  error: string | null;
}

/** Одна команда на одном сервере. */
export async function run(serverId: string, command: string, timeoutSec = 30): Promise<RunResult> {
  const [r] = await toolsApi.bulkExec([serverId], command, timeoutSec);
  return { ok: r.ok && !r.error, stdout: r.stdout, stderr: r.stderr, error: r.error };
}

/** Одинарные кавычки для оболочки. */
export const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Имя контейнера, образа или службы: без пробелов и спецсимволов. */
export const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.@:\/\-]*$/;

export const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

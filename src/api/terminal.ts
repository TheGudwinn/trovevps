import { Channel, invoke } from "@tauri-apps/api/core";

export type TermEvent = { type: "data"; data: string } | { type: "exit"; code: number | null };

export interface Snippet {
  id: string;
  title: string;
  command: string;
  serverId: string | null;
}

export const terminalApi = {
  open: (serverId: string, cols: number, rows: number, tmux: boolean, onEvent: Channel<TermEvent>) =>
    invoke<string>("terminal_open", { serverId, cols, rows, tmux, onEvent }),
  write: (sessionId: string, data: string) => invoke<void>("terminal_write", { sessionId, data }),
  resize: (sessionId: string, cols: number, rows: number) => invoke<void>("terminal_resize", { sessionId, cols, rows }),
  close: (sessionId: string) => invoke<void>("terminal_close", { sessionId }),
};

export const snippetsApi = {
  list: (serverId: string | null) => invoke<Snippet[]>("snippets_list", { serverId }),
  save: (input: { id?: string; title: string; command: string; serverId: string | null }) =>
    invoke<Snippet>("snippets_save", { input }),
  remove: (id: string) => invoke<void>("snippets_delete", { id }),
};

export function decodeBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

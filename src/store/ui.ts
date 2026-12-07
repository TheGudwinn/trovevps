import { create } from "zustand";

export type ModuleId = "servers" | "terminal" | "sftp" | "git" | "backups" | "dashboard" | "audit" | "bulk" | "projects" | "ai" | "logs" | "diagnose" | "domains" | "setup" | "docker" | "cron" | "tunnels" | "settings";

/** Просьба из другого раздела: открыть папку в SFTP или задать вопрос помощнику. */
export interface SftpGoto { serverId: string; path: string }
export interface LogsGoto { serverId: string; src: "journal" | "unit" | "docker" | "file"; name: string }
export interface AiAsk { serverId: string; text: string }

interface UiState {
  sftpGoto: SftpGoto | null;
  aiAsk: AiAsk | null;
  logsGoto: LogsGoto | null;
  setLogsGoto: (g: LogsGoto | null) => void;
  setSftpGoto: (g: SftpGoto | null) => void;
  setAiAsk: (a: AiAsk | null) => void;
  active: ModuleId;
  accent: string;
  paletteOpen: boolean;
  setActive: (m: ModuleId) => void;
  setAccent: (c: string) => void;
  setPalette: (v: boolean) => void;
}

export const useUi = create<UiState>((set) => ({
  sftpGoto: null,
  aiAsk: null,
  logsGoto: null,
  setLogsGoto: (logsGoto) => set({ logsGoto }),
  setSftpGoto: (sftpGoto) => set({ sftpGoto }),
  setAiAsk: (aiAsk) => set({ aiAsk }),
  active: "servers",
  accent: "#6ea8fe",
  paletteOpen: false,
  setActive: (active) => set({ active }),
  setAccent: (accent) => {
    document.documentElement.style.setProperty("--accent", accent);
    set({ accent });
  },
  setPalette: (paletteOpen) => set({ paletteOpen }),
}));

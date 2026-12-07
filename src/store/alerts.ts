import { create } from "zustand";
import { appApi } from "../api/app";

export interface AlertsCfg {
  on: boolean;
  serverIds: string[];
  disk: number;
  mem: number;
  intervalSec: number;
  notify: boolean;
}

export const DEFAULT_ALERTS: AlertsCfg = { on: false, serverIds: [], disk: 90, mem: 95, intervalSec: 60, notify: true };
const KEY = "alerts_cfg";

export async function loadAlertsCfg(): Promise<AlertsCfg> {
  try {
    const raw = await appApi.getSetting(KEY);
    if (!raw) return DEFAULT_ALERTS;
    return { ...DEFAULT_ALERTS, ...(JSON.parse(raw) as Partial<AlertsCfg>) };
  } catch {
    return DEFAULT_ALERTS;
  }
}
export const saveAlertsCfg = (c: AlertsCfg) => appApi.setSetting(KEY, JSON.stringify(c));

export type AlertKind = "down" | "disk" | "mem" | "units";
export interface AlertItem {
  id: string;
  /** server + kind + деталь: пока условие держится, повторно не поднимаем */
  key: string;
  serverId: string;
  serverName: string;
  kind: AlertKind;
  /** русский шаблон + аргументы, переводится при показе */
  ru: string;
  args: (string | number)[];
  ts: number;
  read: boolean;
}

interface AlertsState {
  items: AlertItem[];
  open: boolean;
  setOpen: (v: boolean) => void;
  raise: (a: Omit<AlertItem, "id" | "ts" | "read">) => boolean;
  /** снимает условия, которые больше не выполняются */
  resolveMissing: (serverId: string, activeKeys: Set<string>) => void;
  markRead: () => void;
  clear: () => void;
}

const live = new Set<string>();

export const useAlerts = create<AlertsState>((set) => ({
  items: [],
  open: false,
  setOpen: (open) => set((s) => ({ open, items: open ? s.items.map((i) => ({ ...i, read: true })) : s.items })),
  raise: (a) => {
    if (live.has(a.key)) return false;
    live.add(a.key);
    set((s) => ({ items: [{ ...a, id: crypto.randomUUID(), ts: Date.now(), read: false }, ...s.items].slice(0, 100) }));
    return true;
  },
  resolveMissing: (serverId, activeKeys) => {
    for (const k of [...live]) if (k.startsWith(serverId + "|") && !activeKeys.has(k)) live.delete(k);
  },
  markRead: () => set((s) => ({ items: s.items.map((i) => ({ ...i, read: true })) })),
  clear: () => set({ items: [] }),
}));

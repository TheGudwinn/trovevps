import type { AiMsg } from "../api/ai";
import { t } from "../i18n";

export interface Chat {
  id: string;
  serverId: string | null;
  serverName: string;
  title: string;
  ts: number;
  msgs: AiMsg[];
}

const KEY = "trove.ai.chats";
const MAX_CHATS = 60;

export function loadChats(): Chat[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as Chat[]) : [];
    return Array.isArray(list) ? list.sort((a, b) => b.ts - a.ts) : [];
  } catch {
    return [];
  }
}

export function saveChats(list: Chat[]): Chat[] {
  const next = [...list].sort((a, b) => b.ts - a.ts).slice(0, MAX_CHATS);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* хранилище переполнено: история просто не сохранится */
  }
  return next;
}

export function newChatId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Группа для списка: «Сегодня», «Вчера», «Раньше». */
export function dayGroup(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86_400_000);
  if (diff <= 0) return t("Сегодня");
  if (diff === 1) return t("Вчера");
  return t("Раньше");
}

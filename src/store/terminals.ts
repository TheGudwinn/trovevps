import { create } from "zustand";

export interface TermTab {
  id: string;
  serverId: string;
  title: string;
  color: string | null;
  tmux: boolean;
}

interface TermState {
  tabs: TermTab[];
  activeId: string | null;
  /** вкладка, показанная рядом с активной (разделённый экран) */
  splitId: string | null;
  splitActive: () => void;
  unsplit: () => void;
  add: (t: Omit<TermTab, "id">) => string;
  close: (id: string) => void;
  setActive: (id: string) => void;
}

export const useTerms = create<TermState>((set) => ({
  tabs: [],
  activeId: null,
  splitId: null,
  splitActive: () =>
    set((s) => {
      const cur = s.tabs.find((x) => x.id === s.activeId);
      if (!cur) return s;
      const id = crypto.randomUUID();
      return { tabs: [...s.tabs, { ...cur, id }], splitId: id };
    }),
  unsplit: () => set({ splitId: null }),
  add: (t) => {
    const id = crypto.randomUUID();
    set((s) => ({ tabs: [...s.tabs, { ...t, id }], activeId: id }));
    return id;
  },
  close: (id) =>
    set((s) => {
      const idx = s.tabs.findIndex((t) => t.id === id);
      const tabs = s.tabs.filter((t) => t.id !== id);
      const activeId = s.activeId === id ? (tabs[Math.min(idx, tabs.length - 1)]?.id ?? null) : s.activeId;
      const splitId = s.splitId === id || s.splitId === activeId ? null : s.splitId;
      return { tabs, activeId, splitId };
    }),
  setActive: (id) =>
    set((s) => (id === s.splitId ? { activeId: id, splitId: s.activeId } : { activeId: id })),
}));

/** Функции записи в живые терминалы (не реактивное состояние). */
const writers = new Map<string, (text: string) => void>();
export const termWriters = {
  register: (id: string, fn: (text: string) => void) => writers.set(id, fn),
  unregister: (id: string) => writers.delete(id),
  write: (id: string, text: string) => writers.get(id)?.(text),
};

import { create } from "zustand";

export type ServersViewMode = "tile" | "live";
const KEY = "servers_view";

function read(): ServersViewMode {
  try {
    return localStorage.getItem(KEY) === "live" ? "live" : "tile";
  } catch {
    return "tile";
  }
}

/** Как показывать серверы: спокойные плитки или «живые» карточки с метриками. Хранится на этом компьютере. */
export const useServersView = create<{ mode: ServersViewMode; setMode: (m: ServersViewMode) => void }>((set) => ({
  mode: read(),
  setMode: (mode) => {
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      /* без хранилища просто не запомним */
    }
    set({ mode });
  },
}));

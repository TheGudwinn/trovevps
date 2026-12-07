import { create } from "zustand";
import { appApi } from "../api/app";

export type ThemeMode = "dark" | "light" | "system";

const CACHE = "theme_mode";
const media = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;

export function isThemeMode(v: unknown): v is ThemeMode {
  return v === "dark" || v === "light" || v === "system";
}

export function resolveLight(mode: ThemeMode, systemLight: boolean): boolean {
  return mode === "light" || (mode === "system" && systemLight);
}

function apply(mode: ThemeMode): boolean {
  const light = resolveLight(mode, !!media?.matches);
  document.documentElement.dataset.theme = light ? "light" : "dark";
  return light;
}

function cached(): ThemeMode {
  try {
    const v = localStorage.getItem(CACHE);
    return isThemeMode(v) ? v : "dark";
  } catch {
    return "dark";
  }
}

interface ThemeState {
  mode: ThemeMode;
  /** тема сейчас светлая (с учётом режима «как в системе») */
  light: boolean;
  setMode: (m: ThemeMode, persist?: boolean) => void;
}

const initial = cached();

export const useTheme = create<ThemeState>((set) => ({
  mode: initial,
  light: apply(initial),
  setMode: (mode, persist = true) => {
    try {
      localStorage.setItem(CACHE, mode);
    } catch {
      /* не критично */
    }
    if (persist) void appApi.setSetting("theme", mode).catch(() => undefined);
    set({ mode, light: apply(mode) });
  },
}));

/** Читает сохранённую тему и следит за системной. Вызывается один раз при старте. */
export function initTheme(): () => void {
  void appApi
    .getSetting("theme")
    .then((v) => {
      if (isThemeMode(v) && v !== useTheme.getState().mode) useTheme.getState().setMode(v, false);
    })
    .catch(() => undefined);
  const onChange = () => {
    const { mode } = useTheme.getState();
    if (mode === "system") useTheme.setState({ light: apply(mode) });
  };
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

import { create } from "zustand";
import { EN } from "./en";
import { EN_RS } from "./en4";

export type Lang = "ru" | "en";

const KEY = "trove.lang";

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "ru" || saved === "en") return saved;
  } catch {
    /* хранилище недоступно */
  }
  return typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("ru") ? "ru" : "en";
}

interface LangState {
  lang: Lang;
  setLang: (l: Lang) => void;
}

export const useLang = create<LangState>((set) => ({
  lang: initial(),
  setLang: (lang) => {
    try {
      localStorage.setItem(KEY, lang);
    } catch {
      /* ничего страшного */
    }
    document.documentElement.lang = lang;
    set({ lang });
  },
}));

if (typeof document !== "undefined") document.documentElement.lang = useLang.getState().lang;

/** Текущий язык вне React. */
export const currentLang = (): Lang => useLang.getState().lang;

/**
 * Перевод. Ключ — русский текст: нет перевода, показываем русский.
 * Подстановки: «{0}», «{1}» по порядку аргументов.
 */
export function t(ru: string, ...args: (string | number)[]): string {
  let s = currentLang() === "en" ? (EN[ru] ?? ru) : ru;
  args.forEach((a, i) => {
    s = s.split(`{${i}}`).join(String(a));
  });
  return s;
}

/** Язык для дат и чисел. */
export const locale = () => (currentLang() === "en" ? "en-GB" : "ru-RU");

const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const compiled = Object.entries(EN_RS).map(([ru, en]) => ({
  re: new RegExp("^" + ru.split(/\{[^}]*\}/).map(escapeRe).join("(.*?)") + "$", "s"),
  en,
  plain: !/\{[^}]*\}/.test(ru),
  ru,
}));

/** Перевод текста, пришедшего из Rust (ошибки, проверки, названия задач). Неизвестное остаётся как есть. */
export function tx(msg: string | null | undefined): string {
  if (!msg) return msg ?? "";
  if (currentLang() !== "en") return msg;
  for (const c of compiled) {
    if (c.plain) {
      if (c.ru === msg) return c.en;
      continue;
    }
    const m = c.re.exec(msg);
    if (m) return c.en.replace(/\{(\d+)\}/g, (_, i) => tx(m[Number(i) + 1] ?? ""));
  }
  return EN[msg] ?? msg;
}

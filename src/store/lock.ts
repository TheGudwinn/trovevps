import { create } from "zustand";
import { appApi } from "../api/app";

export interface LockCfg {
  hash: string | null;
  salt: string | null;
  minutes: number;
}
const KEY = "lock_cfg";

export async function loadLockCfg(): Promise<LockCfg> {
  try {
    const raw = await appApi.getSetting(KEY);
    if (raw) return { hash: null, salt: null, minutes: 10, ...(JSON.parse(raw) as Partial<LockCfg>) };
  } catch {
    /* нет настроек */
  }
  return { hash: null, salt: null, minutes: 10 };
}
export const saveLockCfg = (c: LockCfg) => appApi.setSetting(KEY, JSON.stringify(c));

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

export async function hashPassword(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", iterations: 150_000, salt: new TextEncoder().encode(salt) }, key, 256);
  return hex(bits);
}

export const newSalt = () => hex(crypto.getRandomValues(new Uint8Array(16)).buffer);

interface LockState {
  locked: boolean;
  setLocked: (v: boolean) => void;
}
export const useLock = create<LockState>((set) => ({ locked: false, setLocked: (locked) => set({ locked }) }));

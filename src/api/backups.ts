import { invoke } from "@tauri-apps/api/core";
import { t } from "../i18n";

export interface Retention {
  daily: number;
  weekly: number;
  monthly: number;
}

export interface BackupJob {
  id: string;
  serverId: string;
  name: string;
  sources: string[];
  excludes: string[];
  repoUrl: string;
  schedule: string;
  retention: Retention;
  enabled: boolean;
  installed: boolean;
  envKeys: string[];
}

export interface JobInput {
  id?: string;
  serverId: string;
  name: string;
  sources: string[];
  excludes: string[];
  repoUrl: string;
  schedule: string;
  retention: Retention;
  enabled: boolean;
  password: string | null;
  env: Record<string, string> | null;
}

export interface BackupStatus {
  timerActive: boolean;
  running: boolean;
  nextRun: string | null;
  last: { status: "ok" | "partial" | "error"; started: string; finished: string; snapshot: string; code: number } | null;
  logTail: string;
}

export interface Snapshot {
  id: string;
  time: string;
  hostname: string;
  paths: string[];
}

export const backupsApi = {
  list: (serverId: string) => invoke<BackupJob[]>("backup_jobs_list", { serverId }),
  save: (input: JobInput) => invoke<{ job: BackupJob; generatedPassword: string | null }>("backup_job_save", { input }),
  password: (id: string) => invoke<string>("backup_password_get", { id }),
  install: (id: string) => invoke<string>("backup_install", { id }),
  status: (id: string) => invoke<BackupStatus>("backup_status", { id }),
  runNow: (id: string) => invoke<void>("backup_run_now", { id }),
  snapshots: (id: string) => invoke<Snapshot[]>("backup_snapshots", { id }),
  ls: (id: string, snapshot: string) => invoke<string>("backup_snapshot_ls", { id, snapshot }),
  restore: (id: string, snapshot: string, target: string) => invoke<string>("backup_restore", { id, snapshot, target }),
  remove: (id: string, uninstall: boolean) => invoke<void>("backup_job_delete", { id, uninstall }),
};

export const SCHEDULES: { label: string; value: string }[] = [
  { get label() { return t("Каждый день в 03:00"); }, value: "*-*-* 03:00:00" },
  { get label() { return t("Каждые 6 часов"); }, value: "*-*-* 00/6:00:00" },
  { get label() { return t("Раз в неделю, воскресенье 04:00"); }, value: "Sun *-*-* 04:00:00" },
  { get label() { return t("Раз в месяц, 1 числа в 04:00"); }, value: "*-*-01 04:00:00" },
];

export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i > 0) out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return out;
}

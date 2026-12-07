import { invoke } from "@tauri-apps/api/core";
import type { SshCandidate } from "./misc";

export interface BulkResult {
  serverId: string;
  name: string;
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  error: string | null;
  ms: number;
}

export interface CheckItem {
  id: string;
  title: string;
  status: "ok" | "warn" | "info";
  detail: string;
  fix: string | null;
}

export interface ImportSummary {
  servers: number;
  snippets: number;
  skipped: number;
}

export interface BackupBadge {
  serverId: string;
  jobs: number;
  installed: number;
}

export interface DiskEntry {
  path: string;
  sizeKb: number;
}

export interface Site {
  names: string[];
  listen: string[];
  root: string | null;
  proxy: string | null;
  ssl: boolean;
  sizeKb: number | null;
  backend: string | null;
}
export interface Container {
  name: string;
  image: string;
  status: string;
  size: string;
  ports: string;
  workdir: string | null;
}
export interface ServiceInfo {
  name: string;
  source: "systemd" | "pm2";
  active: string;
  workdir: string | null;
  exec: string | null;
  memMb: number | null;
}
export interface ProjectInfo {
  path: string;
  sizeKb: number;
  git: boolean;
  kinds: string[];
}
export interface PortInfo {
  port: string;
  process: string;
  cwd: string | null;
}
export interface SiteHealth {
  domain: string;
  code: number | null;
  certEnd: string | null;
}
export type ServiceKind = "systemd" | "pm2" | "docker";
export interface Inventory {
  sites: Site[];
  containers: Container[];
  services: ServiceInfo[];
  projects: ProjectInfo[];
  ports: PortInfo[];
}

export const toolsApi = {
  diskUsage: (id: string, path: string) => invoke<DiskEntry[]>("disk_usage", { id, path }),
  serviceAction: (id: string, kind: ServiceKind, name: string, action: "restart" | "stop" | "start") =>
    invoke<string>("service_action", { id, kind, name, action }),
  serviceLogs: (id: string, kind: ServiceKind, name: string, lines = 100) => invoke<string>("service_logs", { id, kind, name, lines }),
  siteHealth: (id: string, domains: string[]) => invoke<SiteHealth[]>("site_health", { id, domains }),
  inventoryScan: (id: string) => invoke<Inventory>("inventory_scan", { id }),
  bulkExec: (serverIds: string[], command: string, timeoutSec?: number) =>
    invoke<BulkResult[]>("bulk_exec", { serverIds, command, timeoutSec }),
  securityCheck: (id: string) => invoke<CheckItem[]>("security_check", { id }),
  dataExport: () => invoke<string>("data_export"),
  dataImport: (json: string) => invoke<ImportSummary>("data_import", { json }),
  puttyScan: () => invoke<SshCandidate[]>("putty_scan"),
  puttyImport: (aliases: string[]) => invoke<{ imported: number; skipped: string[] }>("putty_import", { aliases }),
  backupBadges: () => invoke<BackupBadge[]>("backup_badges"),
};

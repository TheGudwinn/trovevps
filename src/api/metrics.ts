import { invoke } from "@tauri-apps/api/core";
import { t } from "../i18n";

export interface Metrics {
  os: string;
  kernel: string;
  uptimeSec: number;
  load: [number, number, number];
  cores: number;
  cpuPercent: number;
  memTotalKb: number;
  memUsedKb: number;
  swapTotalKb: number;
  swapUsedKb: number;
  disks: { mount: string; sizeKb: number; usedKb: number; percent: number }[];
  top: { pid: string; name: string; cpu: number; mem: number }[];
  failedUnits: string[];
}

export const metricsApi = {
  get: (serverId: string) => invoke<Metrics>("metrics_get", { serverId }),
};

export function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d > 0 ? t("{0} д {1} ч", d, h) : h > 0 ? t("{0} ч {1} мин", h, m) : t("{0} мин", m);
}

import { invoke } from "@tauri-apps/api/core";
import { locale, t } from "../i18n";

export type EntryKind = "dir" | "file" | "link" | "other";

export interface FsEntry {
  name: string;
  path: string;
  kind: EntryKind;
  targetIsDir: boolean;
  size: number;
  mtime: number | null;
  mode: number | null;
  owner: string | null;
}

export interface Listing {
  path: string;
  entries: FsEntry[];
}

export interface Bookmark {
  id: string;
  serverId: string;
  path: string;
  title: string;
}

export interface TaskInfo {
  id: string;
  kind: "upload" | "download";
  title: string;
  serverId: string;
  state: "running" | "done" | "error" | "cancelled";
  done: number;
  total: number;
  error: string | null;
}

export const sftpApi = {
  list: (serverId: string, path: string | null) => invoke<Listing>("sftp_list", { serverId, path }),
  mkdir: (serverId: string, dir: string, name: string) => invoke<void>("sftp_mkdir", { serverId, dir, name }),
  rename: (serverId: string, path: string, newName: string) => invoke<void>("sftp_rename", { serverId, path, newName }),
  move: (serverId: string, path: string, destDir: string) => invoke<void>("sftp_move", { serverId, path, destDir }),
  remove: (serverId: string, path: string) => invoke<void>("sftp_remove", { serverId, path }),
  chmod: (serverId: string, path: string, mode: number) => invoke<void>("sftp_chmod", { serverId, path, mode }),
  readText: (serverId: string, path: string) => invoke<string>("sftp_read_text", { serverId, path }),
  writeText: (serverId: string, path: string, content: string, backup: boolean) =>
    invoke<void>("sftp_write_text", { serverId, path, content, backup }),
  upload: (serverId: string, localPaths: string[], remoteDir: string) =>
    invoke<string[]>("transfer_upload", { serverId, localPaths, remoteDir }),
  download: (serverId: string, remotePaths: string[], localDir: string) =>
    invoke<string[]>("transfer_download", { serverId, remotePaths, localDir }),
  downloadArchive: (serverId: string, remotePath: string, localDir: string) =>
    invoke<string>("transfer_download_archive", { serverId, remotePath, localDir }),
  uploadArchive: (serverId: string, localPath: string, remoteDir: string) =>
    invoke<string>("transfer_upload_archive", { serverId, localPath, remoteDir }),
};

export const bookmarksApi = {
  list: (serverId: string) => invoke<Bookmark[]>("bookmarks_list", { serverId }),
  add: (serverId: string, path: string, title: string) => invoke<Bookmark>("bookmarks_add", { serverId, path, title }),
  remove: (id: string) => invoke<void>("bookmarks_delete", { id }),
};

export const tasksApi = {
  list: () => invoke<TaskInfo[]>("tasks_list"),
  cancel: (id: string) => invoke<void>("tasks_cancel", { id }),
  clear: () => invoke<void>("tasks_clear"),
};

export const localFs = {
  list: (path: string) => invoke<Listing>("fs_list", { path }),
  home: () => invoke<string>("fs_home"),
  roots: () => invoke<string[]>("fs_roots"),
};

export function formatSize(n: number): string {
  if (n < 1024) return t("{0} Б", n);
  const units = [t("КБ"), t("МБ"), t("ГБ"), t("ТБ")];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function formatDate(sec: number | null): string {
  if (sec == null) return "";
  return new Date(sec * 1000).toLocaleString(locale(), { dateStyle: "short", timeStyle: "short" });
}

export function formatMode(mode: number | null): string {
  if (mode == null) return "";
  return mode.toString(8).padStart(4, "0");
}

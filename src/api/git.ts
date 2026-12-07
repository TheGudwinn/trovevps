import { invoke } from "@tauri-apps/api/core";

export interface Repo {
  path: string;
  branch: string;
  dirty: number;
  lastCommit: string;
  remote: string;
}

export const gitApi = {
  defaultRoots: () => invoke<string[]>("git_default_roots"),
  scan: (serverId: string, roots: string[]) => invoke<Repo[]>("git_scan", { serverId, roots }),
  bundle: (serverId: string, repos: string[], localDir: string) => invoke<string>("git_bundle", { serverId, repos, localDir }),
};

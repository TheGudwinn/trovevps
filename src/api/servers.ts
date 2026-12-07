import { invoke } from "@tauri-apps/api/core";

export type AuthType = "key" | "password" | "agent";

export interface HostKeyInfo {
  keyType: string;
  fingerprint: string;
}

export interface Server {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  color: string | null;
  tags: string[];
  jumpServerId: string | null;
  lastSeen: string | null;
  hasSecret: boolean;
  hostKey: HostKeyInfo | null;
}

export interface ServerInput {
  id?: string;
  name: string;
  host: string;
  port: number;
  username: string;
  authType: AuthType;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  color?: string | null;
  tags: string[];
  jumpServerId?: string | null;
}

export interface HostKeyStatus extends HostKeyInfo {
  status: "new" | "trusted" | "changed";
  pinned: HostKeyInfo | null;
}

export interface ServerTest {
  system: string;
  latencyMs: number;
  tools: { name: string; available: boolean }[];
}

export const serversApi = {
  list: () => invoke<Server[]>("servers_list"),
  save: (input: ServerInput) => invoke<Server>("servers_save", { input }),
  remove: (id: string) => invoke<void>("servers_delete", { id }),
  probeHostKey: (id: string) => invoke<HostKeyStatus>("hostkey_probe", { id }),
  trustHostKey: (id: string, key: HostKeyInfo) => invoke<void>("hostkey_trust", { id, key }),
  test: (id: string) => invoke<ServerTest>("servers_test", { id }),
};

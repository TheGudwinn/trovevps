import { invoke } from "@tauri-apps/api/core";

export interface TunnelStatus {
  id: string;
  total: number;
  active: number;
  lastError: string;
}

export const tunnelsApi = {
  start: (id: string, serverId: string, localPort: number, remoteHost: string, remotePort: number) =>
    invoke<void>("tunnel_start", { id, serverId, localPort, remoteHost, remotePort }),
  startSocks: (id: string, serverId: string, localPort: number) => invoke<void>("tunnel_start_socks", { id, serverId, localPort }),
  startReverse: (id: string, serverId: string, remotePort: number, localHost: string, localPort: number) =>
    invoke<void>("tunnel_start_reverse", { id, serverId, remotePort, localHost, localPort }),
  stop: (id: string) => invoke<void>("tunnel_stop", { id }),
  list: () => invoke<TunnelStatus[]>("tunnel_list"),
};

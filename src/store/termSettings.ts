import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { appApi } from "../api/app";

export interface TermSettings {
  guard: boolean;
  autoReconnect: boolean;
  extra: string[];
}

const KEYS = { guard: "danger_guard", autoReconnect: "auto_reconnect", extra: "danger_extra" } as const;

/** По умолчанию защита и переподключение включены. */
export function useTermSettings() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["term-settings"],
    queryFn: async (): Promise<TermSettings> => {
      const [g, a, e] = await Promise.all([appApi.getSetting(KEYS.guard), appApi.getSetting(KEYS.autoReconnect), appApi.getSetting(KEYS.extra)]);
      return { guard: g !== "0", autoReconnect: a !== "0", extra: (e ?? "").split("\n").map((x) => x.trim()).filter(Boolean) };
    },
    staleTime: Infinity,
  });
  const save = useMutation({
    mutationFn: async (s: TermSettings) => {
      await appApi.setSetting(KEYS.guard, s.guard ? "1" : "0");
      await appApi.setSetting(KEYS.autoReconnect, s.autoReconnect ? "1" : "0");
      await appApi.setSetting(KEYS.extra, s.extra.join("\n"));
      return s;
    },
    onSuccess: (s) => qc.setQueryData(["term-settings"], s),
  });
  const settings: TermSettings = q.data ?? { guard: true, autoReconnect: true, extra: [] };
  return { settings, save: save.mutate };
}

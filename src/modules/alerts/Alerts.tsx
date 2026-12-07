import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing } from "lucide-react";
import { metricsApi } from "../../api/metrics";
import { serversApi, type Server } from "../../api/servers";
import { Button, Modal } from "../../components/ui";
import { loadAlertsCfg, useAlerts, type AlertsCfg } from "../../store/alerts";
import { useUi } from "../../store/ui";
import { locale, t } from "../../i18n";

function notify(title: string, body: string) {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(title, { body });
  } catch {
    /* уведомления недоступны: остаётся значок в приложении */
  }
}

/** Фоновый опрос выбранных серверов. Работает, пока приложение открыто. */
export function useAlertsPoller() {
  const qc = useQueryClient();
  const cfgQ = useQuery({ queryKey: ["alerts-cfg"], queryFn: loadAlertsCfg, staleTime: Infinity });
  const fails = useRef<Record<string, number>>({});
  const cfg = cfgQ.data;

  useEffect(() => {
    if (!cfg?.on || cfg.serverIds.length === 0) return;
    let stop = false;
    const raise = useAlerts.getState().raise;

    async function tick(c: AlertsCfg) {
      const servers = (await qc.fetchQuery({ queryKey: ["servers"], queryFn: serversApi.list, staleTime: 30_000 })) as Server[];
      for (const id of c.serverIds) {
        if (stop) return;
        const s = servers.find((x) => x.id === id);
        if (!s) continue;
        const keys = new Set<string>();
        const fire = (key: string, kind: "down" | "disk" | "mem" | "units", ru: string, args: (string | number)[]) => {
          keys.add(id + "|" + key);
          if (raise({ key: id + "|" + key, serverId: id, serverName: s.name, kind, ru, args }) && c.notify) notify(s.name, t(ru, ...args));
        };
        try {
          const m = await metricsApi.get(id);
          fails.current[id] = 0;
          for (const d of m.disks) if (d.percent >= c.disk) fire("disk:" + d.mount, "disk", "Диск {0} заполнен на {1}%", [d.mount, Math.round(d.percent)]);
          const memPct = m.memTotalKb ? (m.memUsedKb / m.memTotalKb) * 100 : 0;
          if (memPct >= c.mem) fire("mem", "mem", "Память занята на {0}%", [Math.round(memPct)]);
          for (const u of m.failedUnits) fire("unit:" + u, "units", "Служба упала: {0}", [u]);
        } catch {
          fails.current[id] = (fails.current[id] ?? 0) + 1;
          // одна неудача может быть сбоем сети: поднимаем тревогу со второй подряд
          if (fails.current[id] >= 2) fire("down", "down", "Сервер недоступен", []);
          else for (const k of useAlerts.getState().items) if (k.serverId === id && k.kind === "down") keys.add(k.key);
        }
        useAlerts.getState().resolveMissing(id, keys);
      }
    }

    void tick(cfg);
    const timer = setInterval(() => void tick(cfg), Math.max(30, cfg.intervalSec) * 1000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [cfg, qc]);
}

export function AlertsBell() {
  const { items, open, setOpen, clear } = useAlerts();
  const unread = items.filter((i) => !i.read).length;
  const setActive = useUi((s) => s.setActive);
  return (
    <>
      <button className="top-sftp" onClick={() => setOpen(true)} title={t("Оповещения")} aria-label={t("Оповещения")}>
        {unread ? <BellRing size={15} /> : <Bell size={15} />}
        {unread > 0 && <span className="rounded-full bg-[#e5484d] px-1.5 text-[11px] font-semibold leading-4 text-white">{unread}</span>}
      </button>
      {open && (
        <Modal
          title={t("Оповещения")}
          onClose={() => setOpen(false)}
          width="max-w-xl"
          footer={
            <>
              <Button onClick={() => { setOpen(false); setActive("settings"); }}>{t("Настроить")}</Button>
              <Button onClick={clear} disabled={items.length === 0}>{t("Очистить")}</Button>
            </>
          }
        >
          {items.length === 0 ? (
            <p className="text-sm text-muted">{t("Пока тихо. Включите слежение в настройках, и тревоги появятся здесь.")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {items.map((i) => (
                <li key={i.id} className="flex items-start gap-3 rounded-[22px] bg-raised px-4 py-3">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${i.kind === "down" ? "bg-[#e5484d]" : "bg-warn"}`} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm">{t(i.ru, ...i.args)}</div>
                    <div className="text-xs text-muted">
                      {i.serverName} · {new Date(i.ts).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </>
  );
}

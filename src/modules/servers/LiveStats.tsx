import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { metricsApi } from "../../api/metrics";
import type { Server } from "../../api/servers";
import { t } from "../../i18n";

const POINTS = 30;
const tone = (p: number) => (p >= 90 ? "text-danger" : p >= 75 ? "text-warn" : "text-fg");

function MiniRing({ percent, label }: { percent: number; label: string }) {
  const r = 19, c = 2 * Math.PI * r;
  return (
    <div className="flex flex-col items-center gap-1" role="img" aria-label={`${label} ${Math.round(percent)}%`}>
      <div className={clsx("relative h-12 w-12", tone(percent))}>
        <svg viewBox="0 0 46 46" className="h-full w-full -rotate-90">
          <circle cx="23" cy="23" r={r} fill="none" strokeWidth="5" className="stroke-raised" />
          <circle cx="23" cy="23" r={r} fill="none" strokeWidth="5" strokeLinecap="round" stroke="currentColor" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, percent) / 100)} className="transition-[stroke-dashoffset] duration-700 ease-[var(--ease-spring)]" />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-[11px]">{Math.round(percent)}%</span>
      </div>
      <span className="text-[11px] text-muted">{label}</span>
    </div>
  );
}

/** Живая часть карточки: отклик сервера (график) и три кольца CPU, память, диск. Опрашивается раз в 15 секунд. */
export function LiveStats({ server }: { server: Server }) {
  const enabled = !!server.hostKey && server.hasSecret;
  const [rtt, setRtt] = useState<number[]>([]);
  const q = useQuery({
    queryKey: ["metrics-live", server.id],
    enabled,
    retry: false,
    refetchInterval: 15000,
    queryFn: async () => {
      const t0 = performance.now();
      const m = await metricsApi.get(server.id);
      return { m, ms: Math.round(performance.now() - t0) };
    },
  });
  useEffect(() => {
    if (q.data) setRtt((h) => [...h, q.data.ms].slice(-POINTS));
  }, [q.dataUpdatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!enabled) return <p className="text-xs text-muted">{t("Метрики появятся после проверки сервера.")}</p>;
  if (q.isError) return <p className="text-xs text-muted">{t("нет данных")}</p>;
  if (!q.data?.m) return <div className="skel h-24 rounded-2xl" aria-hidden />;

  const { m, ms } = q.data;
  const mem = m.memTotalKb ? (m.memUsedKb / m.memTotalKb) * 100 : 0;
  const disk = (m.disks.find((d) => d.mount === "/") ?? m.disks[0])?.percent ?? 0;
  const max = Math.max(...rtt, 1);
  const pts = rtt.map((v, i) => `${((i / (POINTS - 1)) * 200).toFixed(1)},${(34 - (v / max) * 30).toFixed(1)}`).join(" ");

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs text-muted">
        <span>{t("отклик")}</span>
        <span className="font-mono">{ms} {t("мс")}</span>
      </div>
      {rtt.length > 1 && (
        <svg viewBox="0 0 200 36" className="h-9 w-full text-ok" preserveAspectRatio="none" aria-hidden>
          <polygon points={`0,36 ${pts} ${(((rtt.length - 1) / (POINTS - 1)) * 200).toFixed(1)},36`} fill="currentColor" opacity="0.12" />
          <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      <div className="flex items-start justify-around">
        <MiniRing percent={m.cpuPercent} label={t("процессор")} />
        <MiniRing percent={mem} label={t("память")} />
        <MiniRing percent={disk} label={t("диск")} />
      </div>
    </div>
  );
}

import { Fragment, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import clsx from "clsx";
import { errorMessage } from "../../api/app";
import { formatUptime, metricsApi, type Metrics } from "../../api/metrics";
import { serversApi } from "../../api/servers";
import { formatSize } from "../../api/sftp";
import { Button, Chip, Page } from "../../components/ui";
import { Loading } from "../../components/Orb";
import { DiskModal } from "./DiskModal";
import { ServerSelect } from "../../components/ServerSelect";
import { useUi } from "../../store/ui";
import { t } from "../../i18n";

const HISTORY = 60;
const kbToBytes = (kb: number) => kb * 1024;
const toneBg = (p: number) => (p >= 90 ? "bg-danger" : p >= 75 ? "bg-warn" : "bg-accent");
const toneText = (p: number) => (p >= 90 ? "text-danger" : p >= 75 ? "text-warn" : "text-accent");

function Bar({ percent, className }: { percent: number; className?: string }) {
  return (
    <div className={clsx("h-1.5 overflow-hidden rounded-full bg-raised", className)} role="progressbar" aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
      <div className={clsx("h-full rounded-full transition-[width] duration-500 ease-[var(--ease-spring)]", toneBg(percent))} style={{ width: `${Math.min(100, percent)}%` }} />
    </div>
  );
}

/** Кольцевой индикатор: процент по центру, цвет по порогам. */
function Ring({ percent, label }: { percent: number; label: string }) {
  const r = 38, c = 2 * Math.PI * r;
  return (
    <div className={clsx("relative h-24 w-24 shrink-0", toneText(percent))} role="img" aria-label={`${label} ${Math.round(percent)}%`}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" className="stroke-raised" />
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="9" strokeLinecap="round" stroke="currentColor" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, percent) / 100)} className="transition-[stroke-dashoffset] duration-700 ease-[var(--ease-spring)]" />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-xl font-semibold text-fg">{Math.round(percent)}<span className="text-xs text-muted">%</span></span>
    </div>
  );
}

/** График истории: линия и заливка под ней. */
function Spark({ data, percent }: { data: number[]; percent: number }) {
  if (data.length < 2) return <div className="flex h-12 items-end text-xs text-muted/60">{t("набираю историю…")}</div>;
  const w = 200, h = 48;
  const xy = data.map((v, i) => [(i / (HISTORY - 1)) * w, h - (Math.min(100, v) / 100) * (h - 4) - 2] as const);
  const line = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `0,${h} ${line} ${xy[xy.length - 1][0].toFixed(1)},${h}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={clsx("h-12 w-full", toneText(percent))} preserveAspectRatio="none" aria-hidden>
      <polygon points={area} fill="currentColor" opacity="0.12" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Card({ title, children, className, i = 0 }: { title: string; children: React.ReactNode; className?: string; i?: number }) {
  return (
    <section className={clsx("rise rounded-[30px] bg-panel p-5", className)} style={{ animationDelay: `${i * 45}ms` }}>
      <h2 className="mb-4 text-sm font-medium text-muted">{title}</h2>
      {children}
    </section>
  );
}

/** Что на сервере требует внимания: короткий список причин по порогам. */
function issues(m: Metrics): string[] {
  const out: string[] = [];
  if (m.failedUnits.length) out.push(t("служб упало: {0}", m.failedUnits.length));
  if (m.cpuPercent >= 90) out.push(t("процессор перегружен"));
  const mem = m.memTotalKb ? (m.memUsedKb / m.memTotalKb) * 100 : 0;
  if (mem >= 90) out.push(t("память почти закончилась"));
  if (m.swapTotalKb && m.swapUsedKb / m.swapTotalKb >= 0.9) out.push(t("подкачка занята почти полностью"));
  for (const d of m.disks) if (d.percent >= 85) out.push(t("диск {0} заполнен на {1}%", d.mount, d.percent));
  if (m.cores && m.load[0] > m.cores) out.push(t("нагрузка выше числа ядер"));
  return out;
}

export function DashboardView() {
  const setModule = useUi((s) => s.setActive);
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [pick, setPick] = useState<string | null>(null);
  const [disk, setDisk] = useState<{ mount: string; usedKb: number } | null>(null);
  const serverId = pick ?? servers.data?.[0]?.id ?? null;
  const [cpuHist, setCpuHist] = useState<number[]>([]);
  const [memHist, setMemHist] = useState<number[]>([]);
  const lastId = useRef<string | null>(null);

  const q = useQuery({
    queryKey: ["metrics", serverId],
    enabled: !!serverId,
    queryFn: () => metricsApi.get(serverId!),
    refetchInterval: 5000,
    retry: false,
  });
  const m: Metrics | undefined = q.data;

  useEffect(() => {
    if (lastId.current !== serverId) {
      lastId.current = serverId;
      setCpuHist([]);
      setMemHist([]);
    }
  }, [serverId]);
  useEffect(() => {
    if (!q.data || q.dataUpdatedAt === 0) return;
    const mem = q.data.memTotalKb ? (q.data.memUsedKb / q.data.memTotalKb) * 100 : 0;
    setCpuHist((h) => [...h, q.data.cpuPercent].slice(-HISTORY));
    setMemHist((h) => [...h, mem].slice(-HISTORY));
  }, [q.dataUpdatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (servers.data?.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-10">
        <div className="max-w-sm text-center">
          <Activity size={30} strokeWidth={1.5} className="mx-auto mb-5 text-muted" />
          <h1 className="mb-2 text-lg font-medium">{t("Дашборд")}</h1>
          <p className="mb-6 text-muted">{t("Сначала добавьте сервер.")}</p>
          <Button variant="primary" onClick={() => setModule("servers")}>{t("Добавить сервер")}</Button>
        </div>
      </div>
    );
  }

  const memPct = m && m.memTotalKb ? (m.memUsedKb / m.memTotalKb) * 100 : 0;
  const swapPct = m && m.swapTotalKb ? (m.swapUsedKb / m.swapTotalKb) * 100 : 0;
  const problems = m ? issues(m) : [];

  return (
    <Page
      title={t("Дашборд")}
      actions={
        <>
          <span className="text-xs text-muted">{q.isFetching ? t("Обновляю…") : t("Обновление каждые 5 секунд")}</span>
          <ServerSelect servers={servers.data} value={serverId} onChange={setPick} />
        </>
      }
    >
      {q.isError && (
        <div className="rounded-[30px] bg-panel p-4 text-sm">
          <p className="mb-3 text-danger">{errorMessage(q.error)}</p>
          <Button onClick={() => q.refetch()}>{t("Повторить")}</Button>
        </div>
      )}
      {q.isPending && serverId && (
        <Loading text={t("Подключаюсь к серверу")} state="connecting" />
      )}

      {m && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={problems.length ? "warn" : "ok"}>{problems.length ? t("Есть на что обратить внимание") : t("Всё в порядке")}</Chip>
            <Chip>{m.os || "Linux"}</Chip>
            <Chip>{t("ядро")} {m.kernel}</Chip>
            <Chip>{t("работает")} {formatUptime(m.uptimeSec)}</Chip>
            <Chip>{m.cores} {m.cores === 1 ? t("ядро") : m.cores >= 2 && m.cores <= 4 ? t("ядра") : t("ядер")}</Chip>
          </div>
          {problems.length > 0 && (
            <div className="rise flex flex-col gap-1 rounded-[26px] bg-danger/10 px-5 py-3 text-sm text-danger">
              <span>{problems.join(" · ")}</span>
              {m.failedUnits.length > 0 && <span className="break-all font-mono text-xs opacity-80">{m.failedUnits.join(", ")}</span>}
            </div>
          )}
          <div className="grid gap-4 lg:grid-cols-3">
            <Card i={0} title={t("Процессор")}>
              <div className="mb-3 flex items-center gap-4">
                <Ring percent={m.cpuPercent} label={t("Процессор")} />
                <div className="min-w-0 text-xs text-muted">
                  <div>{t("сейчас")}</div>
                  <div className="mt-0.5 text-sm text-fg">{m.cores} {m.cores === 1 ? t("ядро") : m.cores >= 2 && m.cores <= 4 ? t("ядра") : t("ядер")}</div>
                </div>
              </div>
              <Spark data={cpuHist} percent={m.cpuPercent} />
            </Card>
            <Card i={1} title={t("Память")}>
              <div className="mb-3 flex items-center gap-4">
                <Ring percent={memPct} label={t("Память")} />
                <div className="min-w-0 text-xs text-muted">
                  <div>{t("занято")} <span className="text-sm text-fg">{formatSize(kbToBytes(m.memUsedKb))}</span></div>
                  <div className="mt-0.5">{t("из")} {formatSize(kbToBytes(m.memTotalKb))}</div>
                </div>
              </div>
              <Spark data={memHist} percent={memPct} />
              {m.swapTotalKb > 0 && (
                <div className="mt-3">
                  <div className="mb-1 flex justify-between text-xs text-muted"><span>{t("Подкачка")}</span><span>{formatSize(kbToBytes(m.swapUsedKb))}  {t("из")} {formatSize(kbToBytes(m.swapTotalKb))}</span></div>
                  <Bar percent={swapPct} />
                </div>
              )}
            </Card>
            <Card i={2} title={t("Нагрузка")}>
              <ul className="flex flex-col gap-3.5">
                {([[t("за 1 мин"), m.load[0]], [t("за 5 мин"), m.load[1]], [t("за 15 мин"), m.load[2]]] as const).map(([label, v]) => {
                  const pct = m.cores ? (v / m.cores) * 100 : 0;
                  return (
                    <li key={label}>
                      <div className="mb-1 flex justify-between text-xs"><span className="text-muted">{label}</span><span className="font-mono">{v.toFixed(2)}</span></div>
                      <Bar percent={pct} />
                    </li>
                  );
                })}
              </ul>
              <p className="mt-4 text-xs text-muted">{m.load[0] > m.cores ? t("Нагрузка выше числа ядер: сервер не справляется.") : t("Полная полоса — все {0} яд. заняты работой.", m.cores)}</p>
            </Card>
            <Card i={3} title={t("Диски")}>
              <ul className="flex flex-col gap-4">
                {m.disks.map((d) => (
                  <li key={d.mount}>
                    <div className="mb-1.5 flex items-center justify-between gap-3">
                      <span className="truncate font-mono text-xs">{d.mount}</span>
                      <button className="rounded-full bg-raised px-3 py-1 text-xs text-fg transition-colors hover:bg-line" title={t("Показать, какие папки занимают место и что это такое")} onClick={() => setDisk({ mount: d.mount, usedKb: d.usedKb })}>{t("Что занято")}</button>
                    </div>
                    <Bar percent={d.percent} />
                    <div className="mt-1.5 flex justify-between text-xs text-muted"><span>{formatSize(kbToBytes(d.usedKb))} {t("из")} {formatSize(kbToBytes(d.sizeKb))} · {d.percent}%</span><span>{t("свободно {0}", formatSize(kbToBytes(Math.max(0, d.sizeKb - d.usedKb))))}</span></div>
                  </li>
                ))}
                {m.disks.length === 0 && <li className="text-sm text-muted">{t("Диски не найдены.")}</li>}
              </ul>
            </Card>
            <Card i={4} title={t("Тяжёлые процессы")} className="lg:col-span-2">
              <div className="grid grid-cols-[1fr_7rem_3.5rem] items-center gap-x-4 gap-y-2 text-sm">
                <span className="text-xs text-muted">{t("Процесс")}</span><span className="text-xs text-muted">CPU</span><span className="text-right text-xs text-muted">{t("Память")}</span>
                {m.top.map((p) => (
                  <Fragment key={p.pid}>
                    <span className="truncate">{p.name} <span className="text-xs text-muted">{p.pid}</span></span>
                    <span className="flex items-center gap-2"><Bar percent={p.cpu} className="h-1 flex-1" /><span className="w-10 text-right text-xs">{p.cpu.toFixed(1)}%</span></span>
                    <span className="text-right text-xs">{p.mem.toFixed(1)}%</span>
                  </Fragment>
                ))}
              </div>
            </Card>
          </div>
        </>
      )}
      {disk && serverId && <DiskModal serverId={serverId} mount={disk.mount} usedKb={disk.usedKb} onClose={() => setDisk(null)} />}
    </Page>
  );
}

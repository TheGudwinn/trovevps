import { useEffect, useState } from "react";
import { Orb } from "../../components/Orb";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, Copy, Play, Plus, Square, Trash2 } from "lucide-react";
import { appApi, errorMessage } from "../../api/app";
import { serversApi } from "../../api/servers";
import { tunnelsApi } from "../../api/tunnels";
import { ServerSelect } from "../../components/ServerSelect";
import { Button, Card, Chip, Empty, Field, Input, Modal, Page } from "../../components/ui";
import { retryDelaySec } from "../../lib/tunnelRetry";
import { t } from "../../i18n";

export interface TunnelDef {
  id: string;
  serverId: string;
  name: string;
  localPort: number;
  remoteHost: string;
  remotePort: number;
  /** запускать при старте приложения */
  auto?: boolean;
  /**
   * "socks" — SOCKS5-прокси через сервер; "reverse" — порт remotePort на сервере ведёт на remoteHost:localPort здесь;
   * иначе обычный проброс localPort -> remoteHost:remotePort.
   */
  kind?: "socks" | "reverse";
}

const startDef = (d: TunnelDef) =>
  d.kind === "reverse"
    ? tunnelsApi.startReverse(d.id, d.serverId, d.remotePort, d.remoteHost, d.localPort)
    : d.kind === "socks" ? tunnelsApi.startSocks(d.id, d.serverId, d.localPort) : tunnelsApi.start(d.id, d.serverId, d.localPort, d.remoteHost, d.remotePort);

const KEY = "tunnels_cfg";

export async function loadTunnels(): Promise<TunnelDef[]> {
  try {
    const raw = await appApi.getSetting(KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(v) ? (v as TunnelDef[]) : [];
  } catch {
    return [];
  }
}
const saveTunnels = (l: TunnelDef[]) => appApi.setSetting(KEY, JSON.stringify(l));

/** Туннели, которые пользователь остановил сам: сторож их не трогает до следующего запуска приложения. */
const stoppedByUser = new Set<string>();

/**
 * Следит за туннелями с отметкой «автозапуск»: поднимает их при старте и повторяет с нарастающей паузой,
 * если сервер был недоступен. Ошибки не показываем: туннель можно запустить вручную.
 */
export function startTunnelWatchdog(): () => void {
  const state = new Map<string, { failures: number; next: number }>();
  let working = false;
  const tick = async () => {
    if (working) return;
    working = true;
    try {
      const [defs, running] = await Promise.all([loadTunnels(), tunnelsApi.list().catch(() => null)]);
      if (!running) return;
      const now = Date.now();
      for (const d of defs) {
        if (running.some((r) => r.id === d.id)) {
          state.delete(d.id);
          continue;
        }
        if (!d.auto || stoppedByUser.has(d.id)) continue;
        const st = state.get(d.id) ?? { failures: 0, next: 0 };
        if (now < st.next) continue;
        try {
          await startDef(d);
          state.delete(d.id);
        } catch {
          st.failures += 1;
          st.next = now + retryDelaySec(st.failures) * 1000;
          state.set(d.id, st);
        }
      }
    } finally {
      working = false;
    }
  };
  void tick();
  const h = setInterval(() => void tick(), 5000);
  return () => clearInterval(h);
}

/** Порт 1..65535 или null. */
export function parsePort(s: string): number | null {
  const n = Number(s.trim());
  return /^\d+$/.test(s.trim()) && n >= 1 && n <= 65535 ? n : null;
}

const PRESETS: { label: string; port: number }[] = [
  { label: "PostgreSQL", port: 5432 },
  { label: "MySQL", port: 3306 },
  { label: "Redis", port: 6379 },
  { label: "MongoDB", port: 27017 },
  { label: "HTTP", port: 80 },
];

export function TunnelsView() {
  const qc = useQueryClient();
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [defs, setDefs] = useState<TunnelDef[]>([]);
  const status = useQuery({ queryKey: ["tunnels"], queryFn: tunnelsApi.list, refetchInterval: 2000 });
  const [err, setErr] = useState("");
  const [busyId, setBusyId] = useState("");
  const [adding, setAdding] = useState(false);
  const [serverId, setServerId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [local, setLocal] = useState("5432");
  const [host, setHost] = useState("127.0.0.1");
  const [remote, setRemote] = useState("5432");
  const [auto, setAuto] = useState(true);
  const [mode, setMode] = useState<"fixed" | "socks" | "reverse">("fixed");
  const socks = mode === "socks";
  const reverse = mode === "reverse";
  const [formErr, setFormErr] = useState("");

  useEffect(() => {
    void loadTunnels().then(setDefs);
  }, []);
  useEffect(() => {
    if (!serverId && servers.data?.[0]) setServerId(servers.data[0].id);
  }, [servers.data, serverId]);

  const running = (id: string) => status.data?.find((s) => s.id === id);
  const serverName = (id: string) => servers.data?.find((s) => s.id === id)?.name ?? "?";

  function persist(next: TunnelDef[]) {
    setDefs(next);
    void saveTunnels(next);
  }

  async function start(d: TunnelDef) {
    stoppedByUser.delete(d.id);
    setBusyId(d.id);
    setErr("");
    try {
      await startDef(d);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusyId("");
      void qc.invalidateQueries({ queryKey: ["tunnels"] });
    }
  }
  async function stop(id: string) {
    stoppedByUser.add(id);
    await tunnelsApi.stop(id).catch(() => undefined);
    void qc.invalidateQueries({ queryKey: ["tunnels"] });
  }
  async function remove(d: TunnelDef) {
    await stop(d.id);
    persist(defs.filter((x) => x.id !== d.id));
  }

  function add() {
    const lp = parsePort(local);
    const rp = socks ? 1 : parsePort(remote);
    if (!serverId) return setFormErr(t("Выберите сервер"));
    if (!lp || !rp) return setFormErr(t("Порт должен быть от 1 до 65535"));
    if (!socks && !/^[A-Za-z0-9._:-]+$/.test(host.trim())) return setFormErr(t("Адрес назначения: только имя хоста или IP, без пробелов и символов"));
    if (!reverse && defs.some((d) => d.kind !== "reverse" && d.localPort === lp)) return setFormErr(t("Порт {0} уже занят другим туннелем из списка", lp));
    if (reverse && defs.some((d) => d.kind === "reverse" && d.remotePort === rp)) return setFormErr(t("Порт {0} на сервере уже занят другим туннелем из списка", rp));
    const def: TunnelDef = {
      id: crypto.randomUUID(),
      serverId,
      name: name.trim() || (socks ? "SOCKS5" : `${host.trim()}:${rp}`),
      localPort: lp,
      remoteHost: socks ? "" : host.trim(),
      remotePort: socks ? 0 : rp,
      auto,
      ...(mode !== "fixed" ? { kind: mode } : {}),
    };
    persist([...defs, def]);
    setAdding(false);
    setFormErr("");
    setName("");
    void start(def);
  }

  return (
    <Page
      title={t("Туннели")}
      actions={
        <Button variant="primary" onClick={() => setAdding(true)} disabled={!servers.data?.length}>
          <Plus size={15} />
          {t("Новый туннель")}
        </Button>
      }
    >
      <p className="max-w-2xl text-sm text-muted">
        {t("Туннель открывает порт на этом компьютере и ведёт его к адресу, доступному с сервера. Так можно подключиться к базе или панели, закрытой от интернета. Порт слушается только на этом компьютере. Туннели работают, пока открыто приложение.")}
      </p>
      {err && <p className="text-sm text-danger">{err}</p>}
      {defs.length === 0 ? (
        <Empty icon={<Orb size={64} state="breathing" />} title={t("Туннелей пока нет")}>
          <p className="text-sm text-muted">{t("Например, база PostgreSQL на сервере: локальный порт 5432 → 127.0.0.1:5432.")}</p>
        </Empty>
      ) : (
        <ul className="flex flex-col gap-3">
          {defs.map((d) => {
            const r = running(d.id);
            const addr = `127.0.0.1:${d.localPort}`;
            return (
              <li key={d.id}>
                <Card className="flex flex-wrap items-center gap-4">
                  {r ? <Orb size={20} state="working" /> : <ArrowRightLeft size={18} className="text-muted" />}
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-base font-medium">{d.name}</span>
                      {r ? <Chip tone="ok">{t("работает")}</Chip> : <Chip>{t("остановлен")}</Chip>}
                      {r && r.active > 0 && <Chip>{t("соединений: {0}", r.active)}</Chip>}
                      <button
                        type="button"
                        onClick={() => persist(defs.map((x) => (x.id === d.id ? { ...x, auto: !x.auto } : x)))}
                        aria-pressed={!!d.auto}
                        title={t("Запускать при старте приложения")}
                        className="rounded-full"
                      >
                        <Chip tone={d.auto ? "ok" : "neutral"}>{d.auto ? t("автозапуск") : t("вручную")}</Chip>
                      </button>
                    </div>
                    <span className="truncate font-mono text-xs text-muted">
                      {d.kind === "socks" ? `SOCKS5 ${addr}` : d.kind === "reverse" ? `${t("сервер")} 127.0.0.1:${d.remotePort} → ${d.remoteHost}:${d.localPort}` : `${addr} → ${d.remoteHost}:${d.remotePort}`} · {serverName(d.serverId)}
                    </span>
                    {r?.lastError && <span className="text-xs text-danger">{r.lastError}</span>}
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <Button onClick={() => void navigator.clipboard?.writeText(addr)} title={t("Скопировать адрес")} aria-label={t("Скопировать адрес")}>
                      <Copy size={15} />
                    </Button>
                    {r ? (
                      <Button onClick={() => void stop(d.id)} title={t("Остановить")} aria-label={t("Остановить")}>
                        <Square size={15} />
                      </Button>
                    ) : (
                      <Button variant="primary" busy={busyId === d.id} onClick={() => void start(d)} title={t("Запустить")} aria-label={t("Запустить")}>
                        <Play size={15} />
                      </Button>
                    )}
                    <Button variant="danger" onClick={() => void remove(d)} title={t("Удалить")} aria-label={t("Удалить")}>
                      <Trash2 size={15} />
                    </Button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {adding && (
        <Modal
          title={t("Новый туннель")}
          onClose={() => setAdding(false)}
          footer={
            <>
              <Button onClick={() => setAdding(false)}>{t("Отмена")}</Button>
              <Button variant="primary" onClick={add}>{t("Создать и запустить")}</Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <Field label={t("Сервер")}>
              {() => <ServerSelect servers={servers.data} value={serverId} onChange={setServerId} />}
            </Field>
            <div className="flex gap-1 rounded-full bg-bg p-0.5" role="radiogroup" aria-label={t("Тип туннеля")}>
              {(["fixed", "socks", "reverse"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={mode === v}
                  onClick={() => { setMode(v); setLocal(v === "socks" ? "1080" : "5432"); if (v === "reverse") setHost("127.0.0.1"); }}
                  className={`h-9 flex-1 rounded-full px-3 text-sm transition-colors ${mode === v ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}
                >
                  {v === "socks" ? t("SOCKS5-прокси") : v === "reverse" ? t("С сервера сюда") : t("Порт на адрес")}
                </button>
              ))}
            </div>
            {socks && <p className="text-xs leading-relaxed text-muted">{t("Браузер или программа с настройкой прокси 127.0.0.1:{0} будут ходить в сеть через сервер. Удобно, чтобы открыть внутренние адреса сервера или сменить исходящий IP.", local || "1080")}</p>}
            {reverse && <p className="text-xs leading-relaxed text-muted">{t("Порт на сервере (только для самого сервера) будет вести на службу на этом компьютере. Так можно показать серверу локальный сайт или базу.")}</p>}
            {mode === "fixed" && <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <Button key={p.port} onClick={() => { setLocal(String(p.port)); setRemote(String(p.port)); if (!name) setName(p.label); }}>
                  {p.label}
                </Button>
              ))}
            </div>}
            <Field label={t("Название")} hint={t("Необязательно")}>
              {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />}
            </Field>
            <div className={`grid gap-3 ${socks ? "grid-cols-1" : "grid-cols-2"}`}>
              <Field label={reverse ? t("Порт службы на этом компьютере") : t("Порт на этом компьютере")}>
                {(id) => <Input id={id} value={local} onChange={(e) => setLocal(e.target.value)} inputMode="numeric" className="font-mono" />}
              </Field>
              {!socks && (
                <Field label={reverse ? t("Порт на сервере") : t("Порт назначения")}>
                  {(id) => <Input id={id} value={remote} onChange={(e) => setRemote(e.target.value)} inputMode="numeric" className="font-mono" />}
                </Field>
              )}
            </div>
            {!socks && <Field label={reverse ? t("Адрес службы (с этого компьютера)") : t("Адрес назначения (с точки зрения сервера)")} hint={reverse ? t("127.0.0.1 — этот компьютер. Можно указать другой хост из вашей сети.") : t("127.0.0.1 — сам сервер. Можно указать другой хост из его сети.")}>
              {(id) => <Input id={id} value={host} onChange={(e) => setHost(e.target.value)} className="font-mono" />}
            </Field>}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
              {t("Запускать при старте приложения")}
            </label>
            {formErr && <p className="text-sm text-danger">{formErr}</p>}
          </div>
        </Modal>
      )}
    </Page>
  );
}

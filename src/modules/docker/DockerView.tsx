import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Play, RefreshCw, RotateCw, Square, Trash2 } from "lucide-react";
import { errorMessage } from "../../api/app";
import { serversApi } from "../../api/servers";
import { ServerSelect } from "../../components/ServerSelect";
import { Button, Card, Chip, Empty, Modal, Page } from "../../components/ui";
import { run, SAFE_NAME, sq } from "../../lib/remote";
import { useUi } from "../../store/ui";
import { Loading, Orb } from "../../components/Orb";
import { t } from "../../i18n";

interface Ctr { id: string; name: string; image: string; state: string; status: string; ports: string }
interface Img { id: string; repo: string; tag: string; size: string; age: string }
interface Stat { cpu: string; mem: string }

const CMD =
  "docker ps -a --format '{{json .}}'; echo '---STATS---'; docker stats --no-stream --format '{{json .}}'; echo '---IMG---'; docker images --format '{{json .}}'";

function lines(s: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  for (const l of s.split("\n")) {
    const x = l.trim();
    if (!x.startsWith("{")) continue;
    try {
      out.push(JSON.parse(x));
    } catch {
      /* строка не JSON */
    }
  }
  return out;
}

function parse(stdout: string) {
  const [a, rest = ""] = stdout.split("---STATS---");
  const [b, c = ""] = rest.split("---IMG---");
  const ctrs: Ctr[] = lines(a).map((o) => ({ id: o.ID, name: o.Names, image: o.Image, state: o.State, status: o.Status, ports: o.Ports ?? "" }));
  const stats: Record<string, Stat> = {};
  for (const o of lines(b)) stats[o.Name] = { cpu: o.CPUPerc, mem: (o.MemUsage ?? "").split(" / ")[0] };
  const imgs: Img[] = lines(c).map((o) => ({ id: o.ID, repo: o.Repository, tag: o.Tag, size: o.Size, age: o.CreatedSince }));
  return { ctrs, stats, imgs };
}

type Pending = { title: string; text: string; cmd: string } | null;

export function DockerView() {
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [serverId, setServerId] = useState<string | null>(null);
  const [tab, setTab] = useState<"c" | "i">("c");
  const [data, setData] = useState<ReturnType<typeof parse> | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const setActive = useUi((s) => s.setActive);
  const setLogsGoto = useUi((s) => s.setLogsGoto);

  useEffect(() => {
    if (!serverId && servers.data?.[0]) setServerId(servers.data[0].id);
  }, [servers.data, serverId]);

  async function load() {
    if (!serverId) return;
    setBusy(true);
    setErr("");
    try {
      const r = await run(serverId, CMD, 40);
      if (r.error) setErr(r.error);
      else if (!r.stdout.trim() && /not found|command not found|permission denied/i.test(r.stderr)) {
        setErr(/permission/i.test(r.stderr) ? t("Нет прав на Docker: добавьте пользователя в группу docker или зайдите под root.") : t("На сервере не установлен Docker."));
        setData(null);
      } else setData(parse(r.stdout));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    setData(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId]);

  async function act(cmd: string, ok: string) {
    if (!serverId) return;
    setBusy(true);
    setNote("");
    const r = await run(serverId, cmd, 60).catch((e) => ({ ok: false, stdout: "", stderr: errorMessage(e), error: null }));
    setNote(r.ok ? ok : (r.error ?? r.stderr.trim().split("\n").pop() ?? t("Не получилось")));
    await load();
  }

  const running = useMemo(() => data?.ctrs.filter((c) => c.state === "running").length ?? 0, [data]);

  return (
    <Page
      title="Docker"
      actions={
        <>
          <ServerSelect servers={servers.data} value={serverId} onChange={setServerId} />
          <Button onClick={() => void load()} busy={busy}>
            <RefreshCw size={15} />
            {t("Обновить")}
          </Button>
        </>
      }
    >
      <div role="tablist" className="inline-flex w-fit gap-1 rounded-full bg-panel p-1">
        {([["c", t("Контейнеры")], ["i", t("Образы")]] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`h-9 rounded-full px-5 text-sm transition-colors ${tab === id ? "bg-fg font-medium text-bg" : "text-muted hover:text-fg"}`}>
            {label}
          </button>
        ))}
      </div>
      {err && <p className="text-sm text-danger">{err}</p>}
      {note && <p className="text-sm text-muted">{note}</p>}
      {!data && !err && busy && <Loading text={t("Загружаю")} />}

      {data && tab === "c" && (
        <>
          <p className="text-sm text-muted">{t("Запущено {0} из {1}", running, data.ctrs.length)}</p>
          {data.ctrs.length === 0 ? (
            <Empty icon={<Orb size={64} state="breathing" />} title={t("Контейнеров нет")} />
          ) : (
            <ul className="flex flex-col gap-3">
              {data.ctrs.map((c) => {
                const up = c.state === "running";
                const st = data.stats[c.name];
                return (
                  <li key={c.id}>
                    <Card className="flex flex-wrap items-center gap-4">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${up ? "bg-ok" : c.state === "restarting" ? "bg-warn" : "bg-muted"}`} />
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-base font-medium">{c.name}</span>
                          <Chip tone={up ? "ok" : "neutral"}>{c.status}</Chip>
                          {st && <Chip>{`CPU ${st.cpu} · ${st.mem}`}</Chip>}
                        </div>
                        <span className="truncate font-mono text-xs text-muted">{c.image}{c.ports ? ` · ${c.ports}` : ""}</span>
                      </div>
                      <div className="flex shrink-0 gap-1.5">
                        {!up && <Button aria-label={t("Запустить")} title={t("Запустить")} onClick={() => void act(`docker start ${sq(c.name)}`, t("Запущен: {0}", c.name))}><Play size={15} /></Button>}
                        {up && <Button aria-label={t("Перезапустить")} title={t("Перезапустить")} onClick={() => void act(`docker restart ${sq(c.name)}`, t("Перезапущен: {0}", c.name))}><RotateCw size={15} /></Button>}
                        {up && <Button aria-label={t("Остановить")} title={t("Остановить")} onClick={() => setPending({ title: t("Остановить контейнер?"), text: c.name, cmd: `docker stop ${sq(c.name)}` })}><Square size={15} /></Button>}
                        <Button aria-label={t("Логи")} title={t("Логи")} onClick={() => { if (serverId) { setLogsGoto({ serverId, src: "docker", name: c.name }); setActive("logs"); } }}><FileText size={15} /></Button>
                        <Button variant="danger" aria-label={t("Удалить")} title={t("Удалить")} onClick={() => setPending({ title: t("Удалить контейнер?"), text: t("{0} будет остановлен и удалён вместе с данными внутри (тома останутся).", c.name), cmd: `docker rm -f ${sq(c.name)}` })}><Trash2 size={15} /></Button>
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {data && tab === "i" && (
        <>
          <div>
            <Button onClick={() => setPending({ title: t("Удалить неиспользуемые образы?"), text: t("Будут удалены образы без тега, которые не нужны ни одному контейнеру."), cmd: "docker image prune -f" })}>
              <Trash2 size={15} />
              {t("Убрать неиспользуемые")}
            </Button>
          </div>
          {data.imgs.length === 0 ? (
            <Empty icon={<Orb size={64} state="breathing" />} title={t("Образов нет")} />
          ) : (
            <ul className="flex flex-col gap-3">
              {data.imgs.map((i) => (
                <li key={i.id + i.tag}>
                  <Card className="flex items-center gap-4">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="truncate font-mono text-sm">{i.repo}:{i.tag}</span>
                      <span className="text-xs text-muted">{i.size} · {i.age}</span>
                    </div>
                    <Button variant="danger" aria-label={t("Удалить")} title={t("Удалить")} onClick={() => setPending({ title: t("Удалить образ?"), text: `${i.repo}:${i.tag}`, cmd: `docker rmi ${SAFE_NAME.test(i.id) ? i.id : sq(i.id)}` })}><Trash2 size={15} /></Button>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {pending && (
        <Modal
          title={pending.title}
          onClose={() => setPending(null)}
          footer={
            <>
              <Button variant="primary" onClick={() => setPending(null)}>{t("Отмена")}</Button>
              <Button variant="danger" onClick={() => { const p = pending; setPending(null); void act(p.cmd, t("Готово")); }}>{t("Выполнить")}</Button>
            </>
          }
        >
          <p className="mb-3 text-sm">{pending.text}</p>
          <pre className="rounded-[24px] bg-bg px-4 py-3 font-mono text-xs">{pending.cmd}</pre>
        </Modal>
      )}
    </Page>
  );
}

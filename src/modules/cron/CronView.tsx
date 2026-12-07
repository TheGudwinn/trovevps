import { useEffect, useState } from "react";
import { Loading } from "../../components/Orb";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Pause, Play, Plus, RefreshCw, Trash2, Zap } from "lucide-react";
import { errorMessage } from "../../api/app";
import { serversApi } from "../../api/servers";
import { ServerSelect } from "../../components/ServerSelect";
import { Button, Card, Chip, Field, Input, Modal, Page } from "../../components/ui";
import { b64, run, sq } from "../../lib/remote";
import { t } from "../../i18n";

interface Job { raw: string; on: boolean; schedule: string; cmd: string }
interface Timer { next: string; unit: string; activates: string }

const CMD = [
  "echo '---USER---'; crontab -l 2>&1",
  "echo '---TIMERS---'; systemctl list-timers --all --no-pager --plain 2>&1",
].join("; ");

const FIVE = /^((?:\S+\s+){5})(.+)$/;
const SPECIAL = /^(@(?:reboot|hourly|daily|weekly|monthly|yearly|annually|midnight))\s+(.+)$/;

function parseJob(line: string): Job | null {
  let l = line.trim();
  if (!l) return null;
  let on = true;
  if (l.startsWith("#")) {
    l = l.replace(/^#+\s*/, "");
    on = false;
  }
  const sp = SPECIAL.exec(l);
  if (sp) return { raw: line, on, schedule: sp[1], cmd: sp[2] };
  const m = FIVE.exec(l);
  if (!m) return null;
  const sched = m[1].trim();
  // у закомментированной строки проверяем, что это правда расписание, а не заметка
  if (!on && !/^[\d*\/,\-A-Za-z?]+(\s+[\d*\/,\-A-Za-z?]+){4}$/.test(sched)) return null;
  if (!on && !/^[\d*\/,\-]+\s/.test(sched)) return null;
  return { raw: line, on, schedule: sched, cmd: m[2] };
}

/** Короткое описание расписания человеческим языком для самых частых случаев. */
export function describe(s: string): string {
  const sp: Record<string, string> = {
    "@reboot": t("при запуске сервера"), "@hourly": t("каждый час"), "@daily": t("каждый день"), "@midnight": t("каждую ночь"),
    "@weekly": t("раз в неделю"), "@monthly": t("раз в месяц"), "@yearly": t("раз в год"), "@annually": t("раз в год"),
  };
  if (sp[s]) return sp[s];
  const [mi, h, dom, mo, dow] = s.split(/\s+/);
  const two = (x: string) => x.padStart(2, "0");
  if (/^\*\/(\d+)$/.test(mi) && h === "*" && dom === "*" && mo === "*" && dow === "*") return t("каждые {0} мин", mi.slice(2));
  if (mi === "*" && h === "*" && dom === "*" && mo === "*" && dow === "*") return t("каждую минуту");
  if (/^\d+$/.test(mi) && h === "*" && dom === "*" && mo === "*" && dow === "*") return t("каждый час в :{0}", two(mi));
  if (/^\d+$/.test(mi) && /^\d+$/.test(h) && dom === "*" && mo === "*" && dow === "*") return t("каждый день в {0}:{1}", two(h), two(mi));
  if (/^\d+$/.test(mi) && /^\d+$/.test(h) && dom === "*" && mo === "*" && /^\d$/.test(dow)) {
    const days = [t("воскресенье"), t("понедельник"), t("вторник"), t("среда"), t("четверг"), t("пятница"), t("суббота"), t("воскресенье")];
    return t("{0} в {1}:{2}", days[Number(dow)], two(h), two(mi));
  }
  if (/^\d+$/.test(mi) && /^\d+$/.test(h) && /^\d+$/.test(dom) && mo === "*" && dow === "*") return t("{0}-го числа в {1}:{2}", dom, two(h), two(mi));
  return s;
}

function parse(stdout: string) {
  const [u, rest = ""] = stdout.split("---TIMERS---");
  const userPart = u.replace("---USER---", "").trim();
  const noTab = /no crontab for/i.test(userPart);
  const jobs: Job[] = noTab ? [] : userPart.split("\n").map(parseJob).filter((j): j is Job => !!j);
  const timers: Timer[] = [];
  for (const l of rest.split("\n")) {
    const tk = l.trim().split(/\s+/);
    if (tk.length < 2 || !/\.timer$/.test(tk[tk.length - 2])) continue;
    const next = /^n\/a/.test(tk[0]) ? "—" : l.match(/(\d+\s?(?:s|min|h|d|w|month|y)\w*(?:\s\d+\s?\w+)?)\s+left/)?.[1] ?? tk.slice(0, 4).join(" ");
    timers.push({ next, unit: tk[tk.length - 2], activates: tk[tk.length - 1] });
  }
  return { jobs, timers, userRaw: noTab ? "" : userPart, noTab };
}

type Pending = { title: string; text: string; go: () => void } | null;

export function CronView() {
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [serverId, setServerId] = useState<string | null>(null);
  const [data, setData] = useState<ReturnType<typeof parse> | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [sched, setSched] = useState("0 3 * * *");
  const [cmd, setCmd] = useState("");
  const [pending, setPending] = useState<Pending>(null);

  useEffect(() => {
    if (!serverId && servers.data?.[0]) setServerId(servers.data[0].id);
  }, [servers.data, serverId]);

  async function load() {
    if (!serverId) return;
    setBusy(true);
    setErr("");
    try {
      const r = await run(serverId, CMD, 30);
      if (r.error) setErr(r.error);
      else setData(parse(r.stdout));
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

  /** Записывает crontab целиком. Старый сохраняется в ~/.crontab.vpsdesk.bak. */
  async function writeCron(text: string, ok: string) {
    if (!serverId) return;
    setBusy(true);
    setNote("");
    const body = text.endsWith("\n") || text === "" ? text : text + "\n";
    const c = `crontab -l > ~/.crontab.vpsdesk.bak 2>/dev/null; echo ${sq(b64(body))} | base64 -d | crontab - 2>&1`;
    const r = await run(serverId, c, 30).catch((e) => ({ ok: false, stdout: "", stderr: errorMessage(e), error: null }));
    const msg = (r.stdout + r.stderr).trim();
    setNote(r.ok && !msg ? ok : msg || (r.error ?? t("Не получилось")));
    await load();
  }
  async function sh(command: string, ok: string) {
    if (!serverId) return;
    setBusy(true);
    setNote("");
    const r = await run(serverId, command, 60).catch((e) => ({ ok: false, stdout: "", stderr: errorMessage(e), error: null }));
    setNote(r.ok ? ok : (r.error ?? (r.stderr.trim() || t("Не получилось"))));
    await load();
  }

  const lines = () => (data?.userRaw ? data.userRaw.split("\n") : []);
  function toggle(j: Job) {
    const next = lines().map((l) => (l === j.raw ? (j.on ? "# " + l : l.replace(/^#+\s*/, "")) : l));
    void writeCron(next.join("\n"), j.on ? t("Задача отключена") : t("Задача включена"));
  }
  function remove(j: Job) {
    setPending({
      title: t("Удалить задачу?"),
      text: `${j.schedule} ${j.cmd}`,
      go: () => void writeCron(lines().filter((l) => l !== j.raw).join("\n"), t("Задача удалена")),
    });
  }
  function add() {
    const s = sched.trim();
    if (!(SPECIAL.test(s + " x") || /^(\S+\s+){4}\S+$/.test(s)) || !cmd.trim()) return setNote(t("Проверьте расписание (5 полей) и команду"));
    setAdding(false);
    void writeCron([...lines(), `${s} ${cmd.trim()}`].join("\n"), t("Задача добавлена"));
    setCmd("");
  }

  return (
    <Page
      title={t("Расписание")}
      actions={
        <>
          <ServerSelect servers={servers.data} value={serverId} onChange={setServerId} />
          <Button onClick={() => setAdding(true)} disabled={!serverId}>
            <Plus size={15} />
            {t("Новая задача")}
          </Button>
          <Button onClick={() => void load()} busy={busy}>
            <RefreshCw size={15} />
            {t("Обновить")}
          </Button>
        </>
      }
    >
      {err && <p className="text-sm text-danger">{err}</p>}
      {note && <p className="text-sm text-muted">{note}</p>}
      {!data && busy && !err && <Loading text={t("Загружаю")} />}
      {data && (
        <>
          <h2 className="text-base font-medium">{t("Задачи cron (текущий пользователь)")}</h2>
          {data.jobs.length === 0 ? (
            <p className="text-sm text-muted">{t("Задач нет.")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {data.jobs.map((j, i) => (
                <li key={i}>
                  <Card className="flex flex-wrap items-center gap-4">
                    <CalendarClock size={18} className={j.on ? "text-ok" : "text-muted"} />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base font-medium">{describe(j.schedule)}</span>
                        <Chip>{j.schedule}</Chip>
                        {!j.on && <Chip tone="warn">{t("отключена")}</Chip>}
                      </div>
                      <span className="truncate font-mono text-xs text-muted" title={j.cmd}>{j.cmd}</span>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <Button onClick={() => toggle(j)} aria-label={j.on ? t("Отключить") : t("Включить")} title={j.on ? t("Отключить") : t("Включить")}>{j.on ? <Pause size={15} /> : <Play size={15} />}</Button>
                      <Button variant="danger" onClick={() => remove(j)} aria-label={t("Удалить")} title={t("Удалить")}><Trash2 size={15} /></Button>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted">{t("Перед каждым изменением прежний crontab сохраняется в ~/.crontab.vpsdesk.bak.")}</p>

          <h2 className="mt-2 text-base font-medium">{t("Таймеры systemd")}</h2>
          {data.timers.length === 0 ? (
            <p className="text-sm text-muted">{t("Таймеров нет.")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {data.timers.map((tm) => (
                <li key={tm.unit}>
                  <Card className="flex flex-wrap items-center gap-4">
                    <CalendarClock size={18} className="text-muted" />
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="truncate text-base font-medium">{tm.unit}</span>
                      <span className="truncate font-mono text-xs text-muted">{tm.activates} · {t("следующий запуск: {0}", tm.next)}</span>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <Button onClick={() => void sh(`systemctl start ${sq(tm.activates)} 2>&1`, t("Запущено: {0}", tm.activates))} title={t("Запустить сейчас")} aria-label={t("Запустить сейчас")}><Zap size={15} /></Button>
                      <Button
                        onClick={() => setPending({ title: t("Отключить таймер?"), text: t("{0} перестанет срабатывать по расписанию.", tm.unit), go: () => void sh(`systemctl disable --now ${sq(tm.unit)} 2>&1`, t("Таймер отключён")) })}
                        title={t("Отключить")}
                        aria-label={t("Отключить")}
                      >
                        <Pause size={15} />
                      </Button>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {adding && (
        <Modal
          title={t("Новая задача cron")}
          onClose={() => setAdding(false)}
          footer={
            <>
              <Button onClick={() => setAdding(false)}>{t("Отмена")}</Button>
              <Button variant="primary" onClick={add}>{t("Добавить")}</Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <Field label={t("Расписание")} hint={t("Пять полей: минута час день месяц день_недели. Например 0 3 * * * — каждый день в 03:00.")}>
              {(id) => <Input id={id} value={sched} onChange={(e) => setSched(e.target.value)} className="font-mono" />}
            </Field>
            <p className="-mt-2 text-sm text-muted">{describe(sched.trim())}</p>
            <Field label={t("Команда")}>
              {(id) => <Input id={id} value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="/usr/local/bin/backup.sh >> /var/log/backup.log 2>&1" className="font-mono" />}
            </Field>
          </div>
        </Modal>
      )}
      {pending && (
        <Modal
          title={pending.title}
          onClose={() => setPending(null)}
          footer={
            <>
              <Button variant="primary" onClick={() => setPending(null)}>{t("Отмена")}</Button>
              <Button variant="danger" onClick={() => { const p = pending; setPending(null); p.go(); }}>{t("Выполнить")}</Button>
            </>
          }
        >
          <p className="text-sm">{pending.text}</p>
        </Modal>
      )}
    </Page>
  );
}

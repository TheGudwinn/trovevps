import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Copy, Play, Layers } from "lucide-react";
import { errorMessage } from "../../api/app";
import { serversApi } from "../../api/servers";
import { toolsApi, type BulkResult } from "../../api/tools";
import { DangerConfirm } from "../../components/DangerConfirm";
import { Button, Card, Chip, Page, Textarea } from "../../components/ui";
import { checkDanger } from "../../lib/danger";
import { useTermSettings } from "../../store/termSettings";
import { useUi } from "../../store/ui";
import { t, tx } from "../../i18n";

const EXAMPLES = ["uptime", "df -h /", "free -h", "systemctl is-active nginx", "apt list --upgradable 2>/dev/null | tail -n +2 | wc -l"];

export function BulkView() {
  const setModule = useUi((s) => s.setActive);
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const { settings } = useTermSettings();
  const [selected, setSelected] = useState<string[]>([]);
  const [command, setCommand] = useState("");
  const [danger, setDanger] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const list = servers.data ?? [];
  const tags = useMemo(() => [...new Set(list.flatMap((s) => s.tags))].sort(), [list]);
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const byTag = (t: string) => {
    const ids = list.filter((s) => s.tags.includes(t)).map((s) => s.id);
    const all = ids.every((i) => selected.includes(i));
    setSelected((s) => (all ? s.filter((x) => !ids.includes(x)) : [...new Set([...s, ...ids])]));
  };

  const run = useMutation({ mutationFn: () => toolsApi.bulkExec(selected, command) });
  const results: BulkResult[] = run.data ?? [];
  const okCount = results.filter((r) => r.ok).length;

  function start() {
    const d = settings.guard ? checkDanger(command, settings.extra) : null;
    if (d) setDanger(d.reason);
    else run.mutate();
  }

  if (servers.data?.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-10">
        <div className="max-w-sm text-center">
          <Layers size={30} strokeWidth={1.5} className="mx-auto mb-5 text-muted" />
          <h1 className="mb-2 text-lg font-medium">{t("Массовые команды")}</h1>
          <p className="mb-6 text-muted">{t("Сначала добавьте серверы.")}</p>
          <Button variant="primary" onClick={() => setModule("servers")}>{t("Добавить сервер")}</Button>
        </div>
      </div>
    );
  }

  return (
    <Page title={t("Массовые команды")} note={t("Одна команда сразу на нескольких серверах, результат отдельно по каждому. Серверы удобно выбирать по тегам. Сама команда в журнал не записывается.")}>
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-1 text-xs font-medium text-muted">{t("Серверы")}</span>
          {tags.map((t) => (
            <button key={t} onClick={() => byTag(t)} className="rounded-full bg-raised px-3.5 py-1.5 text-xs text-muted transition-colors hover:bg-fg hover:text-bg">
              #{t}
            </button>
          ))}
          <span className="flex-1" />
          <button className="text-xs text-muted hover:text-fg" onClick={() => setSelected(selected.length === list.length ? [] : list.map((s) => s.id))}>
            {selected.length === list.length ? t("Снять все") : t("Выбрать все")}
          </button>
        </div>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
          {list.map((s) => (
            <li key={s.id}>
              <label className="flex cursor-pointer items-center gap-3 rounded-full bg-raised px-4 py-2.5 text-sm transition-colors hover:bg-ink-3">
                <input type="checkbox" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} />
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color ?? "var(--color-muted)" }} />
                <span className="truncate">{s.name}</span>
              </label>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="flex flex-col gap-3">
        <label htmlFor="bulk-cmd" className="text-xs font-medium text-muted">{t("Команда")}</label>
        <Textarea id="bulk-cmd" rows={3} spellCheck={false} className="font-mono" value={command} onChange={(e) => setCommand(e.target.value)} placeholder="uptime" />
        <div className="flex flex-wrap items-center gap-2">
          {EXAMPLES.map((x) => (
            <button key={x} onClick={() => setCommand(x)} className="rounded-full bg-raised px-3 py-1.5 font-mono text-[11px] text-muted transition-colors hover:text-fg">
              {x.length > 28 ? x.slice(0, 28) + "…" : x}
            </button>
          ))}
          <span className="flex-1" />
          <Button variant="primary" disabled={selected.length === 0 || !command.trim()} busy={run.isPending} onClick={start}>
            {!run.isPending && <Play size={15} />} {run.isPending ? t("Выполняю…") : t("Выполнить на {0}", selected.length)}
          </Button>
        </div>
      </Card>

      {run.isError && <p className="text-sm text-danger">{errorMessage(run.error)}</p>}

      {results.length > 0 && (
        <>
          <p className="text-sm text-muted">
            
            {t("Успешно:")} <span className="text-ok">{okCount}</span>  {t("из")} {results.length}
          </p>
          <ul className="flex flex-col gap-3">
            {results.map((r) => {
              const text = tx(r.error) || ([r.stdout, r.stderr].filter(Boolean).join("\n") || t("(пустой вывод)"));
              return (
                <li key={r.serverId} className="rounded-[30px] bg-panel p-5">
                  <div className="mb-3 flex items-center gap-3">
                    <span className="font-medium">{r.name}</span>
                    <Chip tone={r.ok ? "ok" : "danger"}>{r.error ? t("не подключились") : r.ok ? t("готово") : t("код {0}", r.code ?? "?")}</Chip>
                    <span className="text-xs text-muted">{r.ms}  {t("мс")}</span>
                    <span className="flex-1" />
                    <button
                      aria-label={t("Копировать вывод")}
                      className="rounded-full p-2 text-muted transition-colors hover:bg-raised hover:text-fg"
                      onClick={() => {
                        navigator.clipboard?.writeText(text).catch(() => {});
                        setCopied(r.serverId);
                        setTimeout(() => setCopied(null), 1200);
                      }}
                    >
                      {copied === r.serverId ? <Check size={15} /> : <Copy size={15} />}
                    </button>
                  </div>
                  <pre className={`max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-[22px] bg-bg px-4 py-3 font-mono text-xs ${r.error ? "text-danger" : ""}`}>{text}</pre>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {danger && <DangerConfirm command={command} reason={danger} onCancel={() => setDanger(null)} onConfirm={() => { setDanger(null); run.mutate(); }} />}
    </Page>
  );
}

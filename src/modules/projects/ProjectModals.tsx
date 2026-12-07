import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { errorMessage } from "../../api/app";
import { toolsApi } from "../../api/tools";
import { Button, Modal } from "../../components/ui";
import { Loader, Loading } from "../../components/Orb";
import type { EntityRef } from "./ProjectCard";
import { t } from "../../i18n";

const VERB = {
  restart: { get ask() { return t("Перезапустить"); }, get doing() { return t("Перезапускаю"); }, get done() { return t("перезапущено"); } },
  stop: { get ask() { return t("Остановить"); }, get doing() { return t("Останавливаю"); }, get done() { return t("остановлено"); } },
  start: { get ask() { return t("Запустить"); }, get doing() { return t("Запускаю"); }, get done() { return t("запущено"); } },
} as const;

export type ActionKind = keyof typeof VERB;

/** Подтверждение и результат перезапуска, остановки или запуска. */
export function ActionModal({ serverId, entity, action, onClose, onDone }: { serverId: string; entity: EntityRef; action: ActionKind; onClose: () => void; onDone: () => void }) {
  const [phase, setPhase] = useState<"ask" | "run" | "done">("ask");
  const [out, setOut] = useState("");
  const [err, setErr] = useState("");
  const v = VERB[action];

  async function run() {
    setPhase("run");
    try {
      setOut(await toolsApi.serviceAction(serverId, entity.kind, entity.name, action));
    } catch (e) {
      setErr(errorMessage(e));
    }
    setPhase("done");
    onDone();
  }

  return (
    <Modal
      title={`${v.ask}: ${entity.label}?`}
      onClose={phase === "run" ? () => {} : onClose}
      footer={
        phase === "ask" ? (
          <>
            <Button onClick={onClose}>{t("Отмена")}</Button>
            <Button variant={action === "stop" ? "danger" : "primary"} onClick={run}>{v.ask}</Button>
          </>
        ) : (
          <Button variant="primary" onClick={onClose} disabled={phase === "run"}>{t("Закрыть")}</Button>
        )
      }
    >
      {phase === "ask" && (
        <p className="text-sm leading-relaxed text-muted">
          {action === "stop" ? t("Пока она остановлена, всё, что от неё зависит (сайт, бот), работать не будет.") : action === "restart" ? t("Короткий перерыв в работе на несколько секунд, пока она поднимается.") : t("Запускаю с теми же настройками, что и раньше.")}  {t("Действие попадёт в журнал.")}
        </p>
      )}
      {phase === "run" && <Loader text={`${v.doing}…`} state="working" />}
      {phase === "done" && (
        <div className="flex flex-col gap-2">
          <p className={`text-sm ${err ? "text-danger" : "text-ok"}`}>{err || t("Готово: {0}.", v.done)}</p>
          {out && <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-bg px-3.5 py-2.5 font-mono text-xs text-muted">{out}</pre>}
        </div>
      )}
    </Modal>
  );
}

/** Последние строки журнала службы или контейнера. */
export function LogsModal({ serverId, entity, onClose, onAsk }: { serverId: string; entity: EntityRef; onClose: () => void; onAsk: () => void }) {
  const [lines, setLines] = useState(100);
  const [copied, setCopied] = useState(false);
  const q = useQuery({
    queryKey: ["logs", serverId, entity.kind, entity.name, lines],
    queryFn: () => toolsApi.serviceLogs(serverId, entity.kind, entity.name, lines),
    retry: false,
    staleTime: 0,
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(q.data ?? "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* буфер недоступен */
    }
  }

  return (
    <Modal
      title={t("Логи: {0}", entity.name)}
      onClose={onClose}
      width="max-w-3xl"
      footer={
        <>
          <Button onClick={onAsk}>{t("Разобрать с ИИ")}</Button>
          <Button onClick={onClose} variant="primary">{t("Закрыть")}</Button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {[100, 300].map((n) => (
          <button
            key={n}
            onClick={() => setLines(n)}
            aria-pressed={lines === n}
            className={`h-8 rounded-full px-3.5 text-xs transition-colors ${lines === n ? "bg-fg text-bg" : "bg-raised text-muted hover:text-fg"}`}
          >
            {n}  {t("строк")}
          </button>
        ))}
        <Button className="!px-3.5 !py-1.5 !text-xs" onClick={() => q.refetch()} busy={q.isFetching}>{t("Обновить")}</Button>
        <button onClick={copy} disabled={!q.data} className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs text-muted transition-colors hover:bg-raised hover:text-fg disabled:opacity-40">
          {copied ? <Check size={13} className="text-ok" /> : <Copy size={13} />}{t("Копировать")}
        </button>
      </div>
      {q.isPending && <Loading compact text={t("Читаю журнал")} state="searching" />}
      {q.isError && <p className="text-sm text-danger">{errorMessage(q.error)}</p>}
      {q.data != null && (
        <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-bg px-4 py-3 font-mono text-[11.5px] leading-relaxed text-muted">
          {q.data || t("Журнал пуст.")}
        </pre>
      )}
    </Modal>
  );
}

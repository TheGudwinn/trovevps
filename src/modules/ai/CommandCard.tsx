import { useState } from "react";
import { Ban, Check, ChevronDown, Copy, Hourglass, SquareTerminal, X } from "lucide-react";
import type { AiToolCall } from "../../api/ai";
import { Orb } from "../../components/Orb";
import { t } from "../../i18n";

export type CallState = "running" | "waiting" | "done" | "stopped";

/** Результат команды приходит строкой «Код выхода: N\n…вывод»: разбираем её для показа. */
function parseResult(content: string): { code: number | null; out: string; denied: boolean; failed: boolean } {
  const m = content.match(/^Код выхода: (\S+)\n?([\s\S]*)$/);
  if (m) {
    const code = Number.isFinite(Number(m[1])) ? Number(m[1]) : null;
    return { code, out: m[2].trim(), denied: false, failed: false };
  }
  const denied = content.startsWith("Пользователь отклонил") || content.startsWith("Остановлено");
  return { code: null, out: content, denied, failed: !denied };
}

/** Одна команда помощника: что и зачем, сама команда, результат. */
export function CommandCard({ call, result, state }: { call: AiToolCall; result?: string; state: CallState }) {
  const parsed = result != null ? parseResult(result) : null;
  const lines = parsed ? parsed.out.split("\n").length : 0;
  const [open, setOpen] = useState(() => parsed != null && !parsed.denied && lines <= 8 && parsed.out.length < 700);
  const [copied, setCopied] = useState(false);
  const cmd = call.args.command ?? "";

  const ok = parsed && !parsed.denied && !parsed.failed && (parsed.code === 0 || parsed.code === null);
  const bad = parsed && !parsed.denied && (parsed.failed || (parsed.code !== null && parsed.code !== 0));

  let badge: React.ReactNode;
  if (!parsed) {
    badge =
      state === "waiting" ? (
        <span className="inline-flex items-center gap-1.5 text-xs text-warn"><Hourglass size={13} />{t("ждёт вашего ответа")}</span>
      ) : state === "running" ? (
        <span className="inline-flex items-center gap-1.5 text-xs text-muted"><Orb size={20} state="working" />{t("выполняю")}</span>
      ) : (
        <span className="text-xs text-muted">{t("не выполнена")}</span>
      );
  } else if (parsed.denied) {
    badge = <span className="inline-flex items-center gap-1.5 text-xs text-muted"><Ban size={13} />{t("отклонена")}</span>;
  } else if (ok) {
    badge = <span className="inline-flex items-center gap-1.5 text-xs text-ok"><Check size={13} />{t("готово")}</span>;
  } else {
    badge = <span className="inline-flex items-center gap-1.5 text-xs text-danger"><X size={13} />{parsed.code != null ? t("код {0}", parsed.code) : t("ошибка")}</span>;
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* буфер недоступен */
    }
  }

  return (
    <div className="overflow-hidden rounded-[22px] bg-panel">
      <div className="flex items-center gap-2.5 px-4 pt-3 text-xs">
        <SquareTerminal size={14} className="shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate text-muted">{call.args.reason || t("Команда на сервере")}</span>
        {badge}
      </div>

      <div className="group relative mx-2 mt-2 rounded-2xl bg-bg px-3.5 py-2.5">
        <code className="block whitespace-pre-wrap break-all pr-8 font-mono text-[12.5px] leading-relaxed">
          <span className="select-none text-muted">$ </span>
          {cmd}
        </code>
        <button
          onClick={copy}
          aria-label={t("Скопировать команду")}
          title={copied ? t("Скопировано") : t("Скопировать команду")}
          className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full text-muted opacity-0 transition hover:bg-raised hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
        >
          {copied ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
        </button>
      </div>

      {parsed && !parsed.denied && (
        <div className="px-2 pb-2 pt-1">
          <button
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="flex w-full items-center gap-2 rounded-full px-3 py-1.5 text-xs text-muted transition hover:bg-raised hover:text-fg"
          >
            <ChevronDown size={14} className={`transition-transform ${open ? "" : "-rotate-90"}`} />
            
            {t("Вывод")}{parsed.out ? ` · ${lines === 1 ? t("{0} строка", lines) : lines < 5 ? t("{0} строки", lines) : t("{0} строк", lines)}` : t(" · пусто")}
          </button>
          {open && parsed.out && (
            <pre className={`mx-1 mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-bg px-3.5 py-2.5 font-mono text-[12px] leading-relaxed ${bad ? "text-danger" : "text-muted"}`}>
              {parsed.out}
            </pre>
          )}
        </div>
      )}
      {!parsed && <div className="h-2" />}
      {parsed?.denied && <div className="h-2" />}
    </div>
  );
}

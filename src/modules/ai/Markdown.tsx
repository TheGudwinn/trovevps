import type { ReactNode } from "react";
import { t } from "../../i18n";

/** Строка с **жирным** и `кодом`. */
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2)
      return <code key={i} className="rounded-md bg-bg px-1.5 py-0.5 font-mono text-[12.5px]">{part.slice(1, -1)}</code>;
    return part;
  });
}

type Block =
  | { t: "h"; text: string }
  | { t: "p"; text: string }
  | { t: "ul"; items: string[] }
  | { t: "ol"; items: string[] }
  | { t: "code"; text: string };

function parse(src: string): Block[] {
  const out: Block[] = [];
  const lines = src.replace(/\r/g, "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim().startsWith("```")) {
      const buf: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith("```"); i++) buf.push(lines[i]);
      out.push({ t: "code", text: buf.join("\n") });
    } else if (/^#{1,6}\s/.test(l)) {
      out.push({ t: "h", text: l.replace(/^#{1,6}\s+/, "") });
    } else if (/^\s*[-*•]\s+/.test(l)) {
      const last = out[out.length - 1];
      const item = l.replace(/^\s*[-*•]\s+/, "");
      if (last?.t === "ul") last.items.push(item);
      else out.push({ t: "ul", items: [item] });
    } else if (/^\s*\d+[.)]\s+/.test(l)) {
      const last = out[out.length - 1];
      const item = l.replace(/^\s*\d+[.)]\s+/, "");
      if (last?.t === "ol") last.items.push(item);
      else out.push({ t: "ol", items: [item] });
    } else if (l.trim()) {
      const last = out[out.length - 1];
      if (last?.t === "p") last.text += "\n" + l;
      else out.push({ t: "p", text: l });
    }
  }
  return out;
}

/** Аккуратный вывод ответа ИИ: заголовки, списки, жирный, код. */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-2.5">
      {parse(text).map((b, i) => {
        if (b.t === "h") return <h4 key={i} className="pt-1 text-[15px] font-semibold">{inline(b.text)}</h4>;
        if (b.t === "code") return <pre key={i} className="overflow-auto rounded-2xl bg-bg px-3.5 py-2.5 font-mono text-xs">{b.text}</pre>;
        if (b.t === "ul")
          return (
            <ul key={i} className="flex flex-col gap-1.5">
              {b.items.map((it, j) => (
                <li key={j} className="flex gap-2.5"><span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span className="min-w-0">{inline(it)}</span></li>
              ))}
            </ul>
          );
        if (b.t === "ol")
          return (
            <ol key={i} className="flex flex-col gap-1.5">
              {b.items.map((it, j) => (
                <li key={j} className="flex gap-2.5"><span className="w-4 shrink-0 text-muted">{j + 1}.</span><span className="min-w-0">{inline(it)}</span></li>
              ))}
            </ol>
          );
        return <p key={i} className="whitespace-pre-wrap">{inline(b.text)}</p>;
      })}
    </div>
  );
}

/** Быстрые ответы под вопросом ИИ: варианты из списка или «Да / Нет»; иначе кнопок нет. */
export function quickReplies(text: string): { label: string; send: string; primary?: boolean }[] {
  const body = text.trim();
  if (!/\?$/.test(body)) return [];
  const lines = body.split("\n");
  const last = lines[lines.length - 1].toLowerCase();
  // Последний сплошной список перед вопросом.
  let opts: string[] = [];
  for (const l of lines) {
    const m = l.match(/^\s*(?:\d+[.)]|[-*•])\s+(.+)$/);
    if (m) opts.push(m[1].replace(/\*\*/g, "").replace(/\s*\(.*\)\s*$/, "").replace(/[.;]$/, "").trim());
    else if (l.trim()) opts = [];
  }
  const choose = /^(какой|какое|какая|какие|что именно|с чего|выберите|что из|which|what|select|choose|where to start)/.test(last) || /(из этих|из предложенн|какой из|какое из|of these|which one|which of)/.test(last);
  if (choose && opts.length >= 2 && opts.length <= 5) {
    // варианты из последнего списка перед вопросом
    return opts.slice(-Math.min(opts.length, 5)).map((o) => ({ label: o.length > 48 ? o.slice(0, 46) + "…" : o, send: o }));
  }
  if (/(хотите|нужно ли|выполнить|выполнил|продолжить|продолжаем|запустить|начать|сделать|применить|согласны|подойд|would you like|do you want|shall i|should i|proceed|ready to|go ahead|want me to)/.test(last) && !choose)
    return [{ label: t("Да, выполняй"), send: t("Да, выполняй"), primary: true }, { label: t("Нет"), send: t("Нет, не нужно") }];
  return [];
}

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, ArrowUp, Cpu, Eye, HardDrive, Hand, History, Plus, ShieldCheck, Square, Trash2, Zap } from "lucide-react";
import { errorMessage } from "../../api/app";
import { aiApi, type AiMsg, type AiToolCall } from "../../api/ai";
import { serversApi } from "../../api/servers";
import { toolsApi } from "../../api/tools";
import { DangerConfirm } from "../../components/DangerConfirm";
import { ServerSelect } from "../../components/ServerSelect";
import { Button, Empty, Modal, Page } from "../../components/ui";
import { Orb, Loader } from "../../components/Orb";
import { checkDanger } from "../../lib/danger";
import { isReadOnly } from "../../lib/readonly";
import { dayGroup, loadChats, newChatId, saveChats, type Chat } from "../../lib/aiHistory";
import { useTermSettings } from "../../store/termSettings";
import { useUi } from "../../store/ui";
import { Markdown, quickReplies } from "./Markdown";
import { CommandCard, type CallState } from "./CommandCard";
import { PlanCard, type PlanPhase } from "./PlanCard";
import { PLAN_TOOL, parsePlan, rollbackOrder, summarize, type Plan, type PlanStep } from "../../lib/aiPlan";
import { locale, t } from "../../i18n";

const OUT_LIMIT = 8000;

/** Грубое скрытие паролей и токенов в выводе перед отправкой провайдеру. */
function redact(text: string): string {
  return text.replace(/\b([A-Za-z0-9_.-]*(pass(word)?|passwd|token|secret|api[_-]?key|private[_-]?key)[A-Za-z0-9_.-]*)(\s*[=:]\s*)(\S+)/gi, "$1$4***");
}

type Mode = "ask" | "read" | "all";

const MODES: { id: Mode; label: string; icon: typeof Hand; tip: string }[] = [
  { id: "ask", get label() { return t("Спрашивать"); }, icon: Hand, get tip() { return t("Каждую команду вы подтверждаете сами"); } },
  { id: "read", get label() { return t("Чтение"); }, icon: Eye, get tip() { return t("Команды только для чтения идут сами, остальное по вашему подтверждению"); } },
  { id: "all", get label() { return t("Авто"); }, icon: Zap, get tip() { return t("Помощник выполняет всё сам, без вопросов. Опасное (rm -r, форматирование, перезагрузка) всё равно спросит, пока включена защита в Настройки → Терминал"); } },
];

const SUGGESTIONS = [
  { icon: HardDrive, get title() { return t("Куда ушло место"); }, get hint() { return t("Найти, что занимает диск"); }, get q() { return t("Почему на сервере мало места?"); } },
  { icon: Cpu, get title() { return t("Что грузит процессор"); }, get hint() { return t("Самые тяжёлые процессы"); }, get q() { return t("Что сейчас сильнее всего грузит процессор?"); } },
  { icon: ShieldCheck, get title() { return t("Проверить nginx"); }, get hint() { return t("Конфиг и сертификаты"); }, get q() { return t("Проверь, всё ли в порядке с nginx и сертификатами"); } },
  { icon: Activity, get title() { return t("Упавшие службы"); }, get hint() { return t("Что не работает сейчас"); }, get q() { return t("Какие службы упали?"); } },
];

interface PlanRun {
  plan: Plan;
  phase: PlanPhase;
  call: AiToolCall;
}

interface Ask {
  call: AiToolCall;
  danger: string | null;
  resolve: (ok: boolean) => void;
}

const timeOf = (ts: number) => new Date(ts).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });

export function AiView() {
  const setModule = useUi((s) => s.setActive);
  const pendingAsk = useUi((s) => s.aiAsk);
  const setPendingAsk = useUi((s) => s.setAiAsk);
  const { settings } = useTermSettings();
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const cfg = useQuery({ queryKey: ["ai-config"], queryFn: aiApi.getConfig });
  const [pick, setPick] = useState<string | null>(null);
  const server = servers.data?.find((s) => s.id === (pick ?? servers.data?.[0]?.id)) ?? null;
  const [msgs, setMsgs] = useState<AiMsg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [phase, setPhase] = useState<"think" | "read">("think");
  const [modeSel, setModeSel] = useState<Mode | null>(() => {
    const v = localStorage.getItem("trove.ai.mode");
    return v === "ask" || v === "read" || v === "all" ? v : null;
  });
  const mode: Mode = modeSel ?? (cfg.data?.autorun ? "read" : "ask");
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [plans, setPlans] = useState<Record<string, PlanRun>>({});
  const plansRef = useRef(plans);
  plansRef.current = plans;
  const decide = useRef<Record<string, (ok: boolean) => void>>({});
  const [chats, setChats] = useState<Chat[]>(loadChats);
  const [histOpen, setHistOpen] = useState(() => localStorage.getItem("trove.ai.hist") !== "0");
  const chatId = useRef<string | null>(null);
  const stop = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs, busy, ask]);

  // Поле ввода растёт вместе с текстом, но не больше ~7 строк.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [text]);

  // История: каждый разговор сохраняется сам.
  useEffect(() => {
    if (!chatId.current || msgs.length === 0) return;
    const first = msgs.find((m) => m.role === "user")?.content ?? t("Разговор");
    const title = first.replace(/\s+/g, " ").slice(0, 60);
    setChats((prev) => {
      // Просто открытый старый разговор не поднимаем наверх списка.
      if (prev.find((c) => c.id === chatId.current)?.msgs === msgs) return prev;
      const rest = prev.filter((c) => c.id !== chatId.current);
      return saveChats([{ id: chatId.current!, serverId: server?.id ?? null, serverName: server?.name ?? "", title, ts: Date.now(), msgs }, ...rest]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgs]);

  const ready = !!cfg.data && (cfg.data.hasKey || cfg.data.baseUrl.startsWith("http://")) && !!cfg.data.model;

  function chooseMode(m: Mode) {
    setModeSel(m);
    localStorage.setItem("trove.ai.mode", m);
  }

  function toggleHist() {
    setHistOpen((v) => {
      localStorage.setItem("trove.ai.hist", v ? "0" : "1");
      return !v;
    });
  }

  function newChat() {
    if (busy) return;
    chatId.current = null;
    setMsgs([]);
    setError("");
    area.current?.focus();
  }

  function openChat(c: Chat) {
    if (busy) return;
    chatId.current = c.id;
    if (c.serverId) setPick(c.serverId);
    setMsgs(c.msgs);
    setError("");
  }

  function removeChat(id: string) {
    setChats((prev) => saveChats(prev.filter((c) => c.id !== id)));
    if (chatId.current === id) newChat();
  }

  function confirm(call: AiToolCall, danger: string | null) {
    return new Promise<boolean>((resolve) => setAsk({ call, danger, resolve }));
  }

  async function runCall(call: AiToolCall): Promise<string> {
    const cmd = (call.args.command ?? "").trim();
    if (!server || !cmd) return t("Команда пустая.");
    const danger = settings.guard ? checkDanger(cmd, settings.extra)?.reason ?? null : null;
    const m = modeRef.current;
    const auto = !danger && (m === "all" || (m === "read" && isReadOnly(cmd)));
    if (!auto && !(await confirm(call, danger))) return "Пользователь отклонил запуск этой команды. Предложи другой путь или объясни, что хотел сделать."; // машинный текст, не переводится
    setPhase("read");
    try {
      const [r] = await toolsApi.bulkExec([server.id], cmd, 60);
      if (r.error) return t("Не удалось выполнить: {0}", r.error);
      const out = [r.stdout, r.stderr].filter(Boolean).join("\n").trim() || t("(пустой вывод)");
      const clipped = out.length > OUT_LIMIT ? out.slice(0, OUT_LIMIT) + t("\n… вывод обрезан") : out;
      return t("Код выхода: {0}\n{1}", r.code ?? "?", redact(clipped));
    } catch (e) {
      return t("Не удалось выполнить: {0}", errorMessage(e));
    }
  }

  // ── Планы: несколько шагов с откатом ──
  const patchPlan = (id: string, fn: (p: PlanRun) => PlanRun) =>
    setPlans((prev) => (prev[id] ? { ...prev, [id]: fn(prev[id]) } : prev));
  const setStep = (id: string, i: number, patch: Partial<PlanStep>) =>
    patchPlan(id, (p) => ({ ...p, plan: { ...p.plan, steps: p.plan.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) } }));

  /** Одна команда плана: подтверждение для опасной, запуск. */
  async function execPlanStep(call: AiToolCall, cmd: string, title: string): Promise<{ ok: boolean; note: string; declined?: boolean }> {
    if (!server) return { ok: false, note: t("Команда пустая.") };
    const danger = settings.guard ? checkDanger(cmd, settings.extra)?.reason ?? null : null;
    if (danger && !(await confirm({ ...call, args: { command: cmd, reason: title } }, danger))) return { ok: false, note: t("Отклонено вами"), declined: true };
    setPhase("read");
    try {
      const [r] = await toolsApi.bulkExec([server.id], cmd, 120);
      if (r.error) return { ok: false, note: r.error };
      const out = [r.stdout, r.stderr].filter(Boolean).join("\n").trim();
      const tail = out ? redact(out.length > 400 ? "…" + out.slice(-400) : out) : "";
      const code = r.code ?? 0;
      return { ok: code === 0, note: code === 0 ? "" : tail ? t("код {0}: {1}", code, tail) : t("код {0}", code) };
    } catch (e) {
      return { ok: false, note: errorMessage(e) };
    }
  }

  async function runPlan(call: AiToolCall): Promise<string> {
    const parsed = parsePlan(call.args);
    if (!parsed.ok) return `Некорректный план: ${parsed.error}. Вызови propose_plan заново.`; // машинный текст
    const id = call.id;
    setPlans((p) => ({ ...p, [id]: { plan: parsed.plan, phase: "review", call } }));
    const approved = await new Promise<boolean>((res) => { decide.current[id] = res; });
    delete decide.current[id];
    if (!approved || stop.current) {
      patchPlan(id, (p) => ({ ...p, phase: "rejected" }));
      return "Пользователь отклонил этот план. Предложи другой путь или спроси, что изменить."; // машинный текст
    }
    patchPlan(id, (p) => ({ ...p, phase: "run" }));
    const steps = parsed.plan.steps;
    let failed = false;
    const local = steps.map((s) => ({ ...s }));
    for (let i = 0; i < steps.length; i++) {
      if (failed || stop.current) {
        local[i].status = "skipped";
        setStep(id, i, { status: "skipped" });
        continue;
      }
      setStep(id, i, { status: "running" });
      const r = await execPlanStep(call, steps[i].command, steps[i].title);
      local[i].status = r.ok ? "done" : r.declined ? "skipped" : "failed";
      local[i].note = r.note;
      setStep(id, i, { status: local[i].status, note: r.note });
      if (!r.ok) failed = true;
    }
    patchPlan(id, (p) => ({ ...p, phase: "end" }));
    return summarize(local);
  }

  async function rollbackPlan(id: string) {
    const run = plansRef.current[id];
    if (!run || busy) return;
    setBusy(true);
    stop.current = false;
    patchPlan(id, (p) => ({ ...p, phase: "rollback" }));
    try {
      for (const i of rollbackOrder(run.plan.steps)) {
        if (stop.current) break;
        const s = run.plan.steps[i];
        setStep(id, i, { status: "rolling", note: undefined });
        const r = await execPlanStep(run.call, s.rollback, t("Откат: {0}", s.title));
        setStep(id, i, { status: r.ok ? "rolledBack" : "rollbackFailed", note: r.note });
        if (!r.ok) break;
      }
    } finally {
      patchPlan(id, (p) => ({ ...p, phase: "end" }));
      setBusy(false);
    }
  }

  async function loop(history: AiMsg[]) {
    setBusy(true);
    setError("");
    stop.current = false;
    let cur = history;
    const maxSteps = modeRef.current === "all" ? 25 : 8;
    try {
      for (let step = 0; step < maxSteps && !stop.current; step++) {
        setPhase("think");
        const turn = await aiApi.chat(cur, server?.name ?? null, true);
        const a: AiMsg = { role: "assistant", content: turn.content, toolCalls: turn.toolCalls };
        cur = [...cur, a];
        setMsgs(cur);
        if (turn.toolCalls.length === 0) break;
        for (const call of turn.toolCalls) {
          const out = stop.current ? "Остановлено пользователем." : await (call.name === PLAN_TOOL ? runPlan(call) : runCall(call));
          cur = [...cur, { role: "tool", content: out, toolCallId: call.id }];
          setMsgs(cur);
        }
        if (step === maxSteps - 1) setError(t("Остановился после нескольких шагов подряд. Напишите «продолжай», если нужно дальше."));
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function send(q: string, base: AiMsg[] = msgs) {
    const t = q.trim();
    if (!t || busy || !server) return;
    setText("");
    if (!chatId.current) chatId.current = newChatId();
    const next: AiMsg[] = [...base, { role: "user", content: t }];
    setMsgs(next);
    loop(next);
  }

  // Результаты команд приклеиваем к самим командам: одна карточка вместо двух блоков.
  const results = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of msgs) if (m.role === "tool" && m.toolCallId) map.set(m.toolCallId, m.content);
    return map;
  }, [msgs]);

  const groups = useMemo(() => {
    const out: { name: string; items: Chat[] }[] = [];
    for (const c of chats) {
      const g = dayGroup(c.ts);
      const last = out[out.length - 1];
      if (last && last.name === g) last.items.push(c);
      else out.push({ name: g, items: [c] });
    }
    return out;
  }, [chats]);

  // Вопрос из раздела «Проекты»: переключаемся на нужный сервер и сразу спрашиваем.
  useEffect(() => {
    if (!pendingAsk || !ready || busy || servers.data == null) return;
    if (server?.id !== pendingAsk.serverId) {
      if (servers.data.some((x) => x.id === pendingAsk.serverId)) setPick(pendingAsk.serverId);
      else setPendingAsk(null);
      return;
    }
    const text = pendingAsk.text;
    setPendingAsk(null);
    chatId.current = null;
    setMsgs([]);
    send(text, []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAsk, ready, server?.id, busy, servers.data]);

  if (servers.data?.length === 0) {
    return (
      <Empty icon={<Orb size={64} state="breathing" />} title={t("ИИ-помощник")}>
        <p className="text-muted">{t("Сначала добавьте сервер.")}</p>
        <Button variant="primary" onClick={() => setModule("servers")}>{t("Добавить сервер")}</Button>
      </Empty>
    );
  }

  if (cfg.data && !ready) {
    return (
      <Empty icon={<Orb size={64} />} title={t("Подключите ИИ")}>
        <p className="text-muted">{t("Помощник сам смотрит сервер, находит причину проблемы и предлагает исправление. Нужен API-ключ любого провайдера: OpenAI, Claude, DeepSeek, OpenRouter, локальная Ollama.")}</p>
        <Button variant="primary" onClick={() => setModule("settings")}>{t("Открыть настройки")}</Button>
      </Empty>
    );
  }

  const host = cfg.data?.baseUrl.replace(/^https?:\/\//, "").split("/")[0];
  const dangerOf = (cmd: string) => (settings.guard ? checkDanger(cmd, settings.extra)?.reason ?? null : null);
  function planCard(c: AiToolCall) {
    let run = plans[c.id];
    if (!run) {
      // Разговор из истории: показываем сохранённый план без живого состояния.
      const p = parsePlan(c.args);
      if (!p.ok) return <p className="rounded-[22px] bg-panel px-4 py-3 text-xs text-muted">{t("План недоступен")}</p>;
      const res = results.get(c.id) ?? "";
      const status = res.startsWith("План выполнен") ? "done" : "pending";
      run = { plan: { ...p.plan, steps: p.plan.steps.map((s) => ({ ...s, status })) }, phase: "rejected", call: c };
      return <PlanCard plan={run.plan} phase="history" danger={dangerOf} onApprove={() => {}} onReject={() => {}} onRollback={() => {}} />;
    }
    return (
      <PlanCard
        plan={run.plan}
        phase={run.phase}
        danger={dangerOf}
        onApprove={() => decide.current[c.id]?.(true)}
        onReject={() => decide.current[c.id]?.(false)}
        onRollback={() => void rollbackPlan(c.id)}
      />
    );
  }
  const reviewing = Object.values(plans).some((p) => p.phase === "review");
  const callState = (c: AiToolCall): CallState => (results.has(c.id) ? "done" : ask?.call.id === c.id ? "waiting" : busy ? "running" : "stopped");

  return (
    <Page
      title={t("ИИ-помощник")}
      scroll={false}
      actions={
        <>
          <ServerSelect servers={servers.data} value={server?.id ?? null} onChange={(id) => { setPick(id); newChat(); }} />
          <Button onClick={toggleHist} aria-pressed={histOpen} title={histOpen ? t("Скрыть историю") : t("Показать историю")}><History size={15} />{t("История")}</Button>
          <Button onClick={newChat} disabled={busy || msgs.length === 0}><Plus size={15} />{t("Новый чат")}</Button>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 gap-4">
        {histOpen && (
          <aside className="rise flex w-64 shrink-0 flex-col gap-1 overflow-y-auto rounded-[30px] bg-panel p-3" aria-label={t("История разговоров")}>
            {chats.length === 0 && <p className="px-3 py-4 text-xs leading-relaxed text-muted">{t("Здесь появятся ваши разговоры с помощником. Они хранятся только на этом компьютере.")}</p>}
            {groups.map((g) => (
              <div key={g.name} className="mb-2">
                <p className="px-3 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-muted">{g.name}</p>
                {g.items.map((c) => (
                  <div key={c.id} className="group relative">
                    <button
                      onClick={() => openChat(c)}
                      disabled={busy}
                      aria-current={chatId.current === c.id ? "true" : undefined}
                      className={`w-full rounded-[18px] px-3 py-2 pr-9 text-left transition-colors hover:bg-raised disabled:opacity-60 ${chatId.current === c.id ? "bg-raised" : ""}`}
                    >
                      <span className="block truncate text-sm">{c.title}</span>
                      <span className="block truncate text-[11px] text-muted">{c.serverName ? `${c.serverName} · ` : ""}{timeOf(c.ts)}</span>
                    </button>
                    <button
                      onClick={() => removeChat(c.id)}
                      disabled={busy}
                      aria-label={t("Удалить разговор")}
                      title={t("Удалить разговор")}
                      className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-muted opacity-0 transition hover:bg-line hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </aside>
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-3 pb-4">
              {msgs.length === 0 ? (
                <div className="rise flex flex-1 flex-col items-center justify-center gap-7 py-8 text-center">
                  <Orb size={64} state="weaving" busy={busy} />
                  <div className="flex flex-col gap-2">
                    <h2 className="text-2xl font-semibold tracking-[-0.01em]">{t("Чем помочь с «{0}»?", server?.name ?? "")}</h2>
                    <p className="mx-auto max-w-md text-sm leading-relaxed text-muted">{t("Опишите проблему или задачу. Помощник сам предложит команды, выполнит их и объяснит результат.")}</p>
                  </div>
                  <div className="grid w-full max-w-xl grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {SUGGESTIONS.map((s) => (
                      <button
                        key={s.q}
                        onClick={() => send(s.q)}
                        className="group flex items-center gap-3.5 rounded-[24px] bg-panel p-3.5 text-left transition-colors hover:bg-raised"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-raised text-muted transition-colors group-hover:bg-line group-hover:text-fg"><s.icon size={18} strokeWidth={1.75} /></span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{s.title}</span>
                          <span className="block truncate text-xs text-muted">{s.hint}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <ul className="flex flex-col gap-3 pt-1">
                  {msgs.map((m, i) => {
                    if (m.role === "tool") return null;
                    if (m.role === "user") {
                      return (
                        <li key={i} className="rise ml-auto w-fit max-w-[80%] whitespace-pre-wrap rounded-[22px] rounded-br-md bg-fg px-4 py-2.5 text-sm leading-relaxed text-bg">{m.content}</li>
                      );
                    }
                    return (
                      <li key={i} className="rise flex flex-col items-start gap-2">
                        {m.content && <div className="w-fit max-w-[88%] rounded-[22px] rounded-bl-md bg-panel px-4 py-3 text-sm leading-relaxed"><Markdown text={m.content} /></div>}
                        {m.toolCalls?.map((c) => (
                          <div key={c.id} className="w-full">
                            {c.name === PLAN_TOOL ? planCard(c) : <CommandCard call={c} result={results.get(c.id)} state={callState(c)} />}
                          </div>
                        ))}
                        {i === msgs.length - 1 && !busy && !m.toolCalls?.length && (
                          <div className="flex flex-wrap gap-2" role="group" aria-label={t("Быстрый ответ")}>
                            {quickReplies(m.content).map((r) => (
                              <button
                                key={r.label}
                                onClick={() => send(r.send)}
                                className={`h-9 rounded-full px-4 text-sm transition-colors ${r.primary ? "bg-fg font-medium text-bg hover:opacity-90" : "bg-raised hover:bg-line"}`}
                              >
                                {r.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                  {busy && !ask && !reviewing && !Object.values(plans).some((p) => p.phase === "run" || p.phase === "rollback") && <li className="rise"><Loader text={phase === "read" ? t("Читаю сервер") : t("Думаю")} state={phase === "read" ? "searching" : "shaping"} /></li>}
                </ul>
              )}
              {error && (
                <div className="flex flex-wrap items-center gap-3 rounded-[22px] bg-danger/10 px-5 py-3 text-sm text-danger" role="alert">
                  <span className="min-w-0 flex-1">{error}</span>
                  {!busy && msgs.length > 0 && (
                    <button onClick={() => loop(msgs)} className="h-8 shrink-0 rounded-full bg-danger/15 px-4 text-xs font-medium transition-colors hover:bg-danger/25">{t("Повторить")}</button>
                  )}
                </div>
              )}
              <div ref={end} />
            </div>
          </div>

          <div className="mx-auto w-full max-w-3xl shrink-0 pt-2">
            <form
              className="rounded-[28px] bg-panel p-2 pl-5 shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.07)] transition-shadow focus-within:shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.2)]"
              onSubmit={(e) => {
                e.preventDefault();
                send(text);
              }}
            >
              <textarea
                ref={area}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send(text);
                  }
                }}
                rows={1}
                placeholder={t("Что случилось или что нужно сделать?")}
                aria-label={t("Сообщение помощнику")}
                className="bare-input mt-2.5 block max-h-[168px] w-full resize-none bg-transparent pr-3 text-sm leading-relaxed text-fg outline-none placeholder:text-muted"
              />
              <div className="mt-1.5 flex items-center gap-2">
                <div className="flex items-center gap-0.5 rounded-full bg-bg p-0.5" role="radiogroup" aria-label={t("Режим выполнения команд")}>
                  {MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={mode === m.id}
                      title={m.tip}
                      onClick={() => chooseMode(m.id)}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs transition-colors ${mode === m.id ? (m.id === "all" ? "bg-warn/20 text-warn" : "bg-raised text-fg") : "text-muted hover:text-fg"}`}
                    >
                      <m.icon size={13} />{m.label}
                    </button>
                  ))}
                </div>
                <span className="ml-auto hidden text-[11px] text-muted md:block">{t("Enter — отправить · Shift+Enter — строка")}</span>
                {busy ? (
                  <button type="button" onClick={() => { stop.current = true; Object.values(decide.current).forEach((f) => f(false)); }} title={t("Остановить после текущего шага")} aria-label={t("Остановить")} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-raised text-fg transition-colors hover:bg-line">
                    <Square size={14} fill="currentColor" />
                  </button>
                ) : (
                  <button type="submit" disabled={!text.trim() || !server} aria-label={t("Отправить")} title={t("Отправить")} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-fg text-bg transition-opacity disabled:opacity-30">
                    <ArrowUp size={18} strokeWidth={2.25} />
                  </button>
                )}
              </div>
            </form>
            <p className="px-4 pt-2 text-center text-[11px] text-muted">{t("Вывод команд уходит провайдеру ИИ ({0}), пароли в нём скрываются. Помощник может ошибаться.", host ?? "")}</p>
          </div>
        </div>
      </div>

      {ask && ask.danger ? (
        <DangerConfirm command={ask.call.args.command ?? ""} reason={ask.danger} onCancel={() => { ask.resolve(false); setAsk(null); }} onConfirm={() => { ask.resolve(true); setAsk(null); }} />
      ) : (
        ask && (
          <Modal
            title={t("Выполнить команду на сервере?")}
            onClose={() => { ask.resolve(false); setAsk(null); }}
            footer={
              <>
                <Button onClick={() => { ask.resolve(false); setAsk(null); }}>{t("Отклонить")}</Button>
                <Button variant="primary" onClick={() => { ask.resolve(true); setAsk(null); }}>{t("Выполнить")}</Button>
              </>
            }
          >
            <p className="mb-3 text-sm text-muted">{t("Сервер:")} {server?.name}. {ask.call.args.reason}</p>
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-[24px] bg-bg px-4 py-3 font-mono text-xs">{ask.call.args.command}</pre>
            <p className="mt-3 text-xs text-muted">{t("Команду предложила нейросеть. Проверьте её: она может ошибаться.")}</p>
          </Modal>
        )
      )}
    </Page>
  );
}

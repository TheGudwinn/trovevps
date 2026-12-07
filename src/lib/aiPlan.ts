/** План ИИ: несколько шагов с командой и (по возможности) командой отката. Чистая логика без UI. */

export const PLAN_TOOL = "propose_plan";
export const MAX_STEPS = 12;
const MAX_CMD = 4000;

export type StepStatus = "pending" | "running" | "done" | "failed" | "skipped" | "rolling" | "rolledBack" | "rollbackFailed";

export interface PlanStep {
  title: string;
  command: string;
  /** пусто — шаг откатить нельзя */
  rollback: string;
  status: StepStatus;
  /** код выхода или текст ошибки */
  note?: string;
}

export interface Plan {
  title: string;
  steps: PlanStep[];
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Разбирает аргументы вызова propose_plan. Модель может прислать мусор: возвращаем понятную ошибку. */
export function parsePlan(args: unknown): { ok: true; plan: Plan } | { ok: false; error: string } {
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  let raw = a.steps;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { ok: false, error: "steps is not valid JSON" };
    }
  }
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: "steps must be a non-empty array" };
  if (raw.length > MAX_STEPS) return { ok: false, error: `at most ${MAX_STEPS} steps` };
  const steps: PlanStep[] = [];
  for (let i = 0; i < raw.length; i++) {
    const s = (raw[i] && typeof raw[i] === "object" ? raw[i] : {}) as Record<string, unknown>;
    const command = str(s.command);
    if (!command) return { ok: false, error: `step ${i + 1}: command is empty` };
    const rollback = str(s.rollback);
    if (command.length > MAX_CMD || rollback.length > MAX_CMD) return { ok: false, error: `step ${i + 1}: command is too long` };
    steps.push({ title: str(s.title) || command.split("\n")[0].slice(0, 60), command, rollback, status: "pending" });
  }
  return { ok: true, plan: { title: str(a.title), steps } };
}

/** Индексы шагов для отката: выполненные и упавшие (мог выполниться наполовину), с командой отката, в обратном порядке. */
export function rollbackOrder(steps: PlanStep[]): number[] {
  const out: number[] = [];
  steps.forEach((s, i) => {
    if ((s.status === "done" || s.status === "failed" || s.status === "rollbackFailed") && s.rollback) out.push(i);
  });
  return out.reverse();
}

/** Выполненные шаги без отката: пользователю нужно знать, что вернуть их автоматически нельзя. */
export function irreversible(steps: PlanStep[]): number[] {
  const out: number[] = [];
  steps.forEach((s, i) => {
    if ((s.status === "done" || s.status === "failed") && !s.rollback) out.push(i);
  });
  return out;
}

export function planFinished(steps: PlanStep[]): boolean {
  return steps.every((s) => s.status !== "pending" && s.status !== "running" && s.status !== "rolling");
}

/** Итог для модели (машинный текст, не переводится). */
export function summarize(steps: PlanStep[]): string {
  const lines = steps.map((s, i) => {
    const st = s.status === "done" ? "выполнен" : s.status === "failed" ? "ОШИБКА" : s.status === "skipped" ? "не выполнялся" : s.status;
    return `${i + 1}. ${s.title}: ${st}${s.note ? ` (${s.note})` : ""}`;
  });
  const failed = steps.some((s) => s.status === "failed");
  return `План ${failed ? "остановлен на ошибке" : "выполнен"}:\n${lines.join("\n")}${failed ? "\nОткат пользователь решает сам, сам откат не запускай." : ""}`;
}

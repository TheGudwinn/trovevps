import { Ban, Check, CircleDashed, ListChecks, Undo2, X } from "lucide-react";
import { Orb } from "../../components/Orb";
import { Button } from "../../components/ui";
import { irreversible, rollbackOrder, type Plan, type PlanStep } from "../../lib/aiPlan";
import { t } from "../../i18n";

export type PlanPhase = "review" | "run" | "end" | "rejected" | "rollback" | "history";

function StepIcon({ s }: { s: PlanStep }) {
  const box = "flex h-6 w-6 shrink-0 items-center justify-center rounded-full";
  switch (s.status) {
    case "done":
      return <span className={`${box} bg-ok/15 text-ok`}><Check size={13} /></span>;
    case "failed":
    case "rollbackFailed":
      return <span className={`${box} bg-danger/15 text-danger`}><X size={13} /></span>;
    case "rolledBack":
      return <span className={`${box} bg-raised text-muted`}><Undo2 size={12} /></span>;
    case "running":
    case "rolling":
      return <span className={box}><Orb size={22} state="working" /></span>;
    case "skipped":
      return <span className={`${box} bg-raised text-muted`}><Ban size={12} /></span>;
    default:
      return <span className={`${box} bg-raised text-muted`}><CircleDashed size={13} /></span>;
  }
}

const statusText = (s: PlanStep) => {
  switch (s.status) {
    case "done": return t("выполнен");
    case "failed": return t("ошибка");
    case "running": return t("выполняю");
    case "skipped": return t("не выполнялся");
    case "rolling": return t("откатываю");
    case "rolledBack": return t("откатан");
    case "rollbackFailed": return t("откат не удался");
    default: return "";
  }
};

/** План из нескольких шагов: просмотр целиком, запуск по порядку, откат выполненного. */
export function PlanCard({
  plan, phase, danger, onApprove, onReject, onRollback,
}: {
  plan: Plan;
  phase: PlanPhase;
  /** причина опасности команды или null */
  danger: (cmd: string) => string | null;
  onApprove: () => void;
  onReject: () => void;
  onRollback: () => void;
}) {
  const canRollback = phase === "end" && rollbackOrder(plan.steps).length > 0;
  const lost = phase === "end" ? irreversible(plan.steps) : [];
  const anyRolled = plan.steps.some((s) => s.status === "rolledBack");

  return (
    <div className="overflow-hidden rounded-[22px] bg-panel">
      <div className="flex items-center gap-2.5 px-4 pt-3 text-xs">
        {phase === "review" ? <Orb size={20} state="listening" /> : <ListChecks size={14} className="shrink-0 text-muted" />}
        <span className="min-w-0 flex-1 truncate text-muted">{plan.title || t("План действий")}</span>
        <span className="text-muted">{t("шагов: {0}", plan.steps.length)}</span>
      </div>

      <ol className="flex flex-col gap-2 p-2">
        {plan.steps.map((s, i) => {
          const d = danger(s.command);
          return (
            <li key={i} className="rounded-2xl bg-bg px-3.5 py-3">
              <div className="flex items-center gap-2.5">
                <StepIcon s={s} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{i + 1}. {s.title}</span>
                {d && <span className="rounded-full bg-warn/15 px-2.5 py-0.5 text-[11px] text-warn" title={d}>{t("опасно")}</span>}
                {statusText(s) && <span className={`text-xs ${s.status === "done" ? "text-ok" : s.status === "failed" || s.status === "rollbackFailed" ? "text-danger" : "text-muted"}`}>{statusText(s)}</span>}
              </div>
              <code className="mt-2 block whitespace-pre-wrap break-all pl-[34px] font-mono text-[12px] leading-relaxed">
                <span className="select-none text-muted">$ </span>{s.command}
              </code>
              <p className="mt-1.5 flex items-start gap-1.5 pl-[34px] font-mono text-[11.5px] leading-relaxed text-muted">
                <Undo2 size={12} className="mt-[3px] shrink-0" />
                {s.rollback ? <span className="whitespace-pre-wrap break-all">{s.rollback}</span> : <span className="font-sans">{t("откатить нельзя")}</span>}
              </p>
              {s.note && (s.status === "failed" || s.status === "rollbackFailed") && (
                <p className="mt-1.5 pl-[34px] text-xs text-danger">{s.note}</p>
              )}
            </li>
          );
        })}
      </ol>

      {phase === "review" && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
          <p className="min-w-0 flex-1 text-xs text-muted">{t("Шаги выполнятся по порядку и остановятся на первой ошибке. Проверьте план: нейросеть может ошибаться.")}</p>
          <Button onClick={onReject}>{t("Отклонить")}</Button>
          <Button variant="primary" onClick={onApprove}>{t("Выполнить план")}</Button>
        </div>
      )}
      {phase === "rejected" && <p className="px-4 pb-3 text-xs text-muted">{t("План отклонён")}</p>}
      {phase === "end" && (canRollback || lost.length > 0 || anyRolled) && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
          <p className="min-w-0 flex-1 text-xs text-muted">
            {anyRolled && !canRollback ? t("Выполненные шаги откатаны.") : lost.length > 0 ? t("Без отката остались шаги: {0}", lost.map((n) => n + 1).join(", ")) : t("Шаги можно откатить в обратном порядке.")}
          </p>
          {canRollback && <Button onClick={onRollback}><Undo2 size={15} />{t("Откатить")}</Button>}
        </div>
      )}
      {(phase === "run" || phase === "rollback") && (
        <p className="px-4 pb-3 text-xs text-muted">{phase === "run" ? t("Выполняю план…") : t("Откатываю шаги…")}</p>
      )}
    </div>
  );
}

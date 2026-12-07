import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { ArrowDownToLine, ArrowUpFromLine, X } from "lucide-react";
import { formatSize, tasksApi, type TaskInfo } from "../../api/sftp";
import { Orb } from "../../components/Orb";
import { Button } from "../../components/ui";
import { t, tx } from "../../i18n";

/** Подписка на `task:update`: список задач живёт в кэше запросов. */
export function useTasks() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["tasks"], queryFn: tasksApi.list });
  useEffect(() => {
    const un = listen<TaskInfo>("task:update", (ev) => {
      qc.setQueryData<TaskInfo[]>(["tasks"], (old = []) => {
        const i = old.findIndex((t) => t.id === ev.payload.id);
        if (i < 0) return [...old, ev.payload];
        const next = old.slice();
        next[i] = ev.payload;
        return next;
      });
      if (ev.payload.state === "done") qc.invalidateQueries({ queryKey: ["fs"] });
    });
    return () => {
      un.then((f) => f());
    };
  }, [qc]);
  return q.data ?? [];
}

const STATE: Record<TaskInfo["state"], string> = { running: "", get done() { return t("Готово"); }, get error() { return t("Ошибка"); }, get cancelled() { return t("Отменено"); } };

export function TaskPanel({ tasks }: { tasks: TaskInfo[] }) {
  const qc = useQueryClient();
  if (tasks.length === 0) return null;
  const finished = tasks.some((t) => t.state !== "running");
  return (
    <div className="rounded-[30px] bg-panel">
      <div className="flex items-center justify-between px-4 py-2">
        <h3 className="text-xs font-medium text-muted">{t("Передачи")}</h3>
        {finished && (
          <Button className="px-2 py-1 text-xs" onClick={() => tasksApi.clear().then(() => qc.invalidateQueries({ queryKey: ["tasks"] }))}>
            
            {t("Убрать завершённые")}
          </Button>
        )}
      </div>
      <ul className="max-h-40 overflow-y-auto px-4 pb-3">
        {tasks.slice().reverse().map((task) => {
          const pct = task.total > 0 ? Math.min(100, Math.round((task.done / task.total) * 100)) : task.state === "done" ? 100 : 0;
          return (
            <li key={task.id} className="flex items-center gap-3 py-1.5 text-sm">
              {task.state === "running" ? <span className="shrink-0"><Orb size={20} state="working" /></span> : task.kind === "upload" ? <ArrowUpFromLine size={14} className="shrink-0 text-muted" /> : <ArrowDownToLine size={14} className="shrink-0 text-muted" />}
              <span className="w-48 shrink-0 truncate" title={tx(task.title)}>{tx(task.title)}</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div className={task.state === "error" ? "h-full bg-danger" : "h-full bg-accent"} style={{ width: task.total === 0 && task.state === "running" ? "100%" : `${pct}%`, opacity: task.total === 0 && task.state === "running" ? 0.35 : 1 }} />
              </div>
              <span className="w-40 shrink-0 truncate text-right text-xs text-muted" title={tx(task.error)}>
                {task.state === "running" ? (task.total > 0 ? t("{0} из {1}", formatSize(task.done), formatSize(task.total)) : formatSize(task.done)) : task.state === "error" ? tx(task.error) : STATE[task.state]}
              </span>
              {task.state === "running" && (
                <button onClick={() => tasksApi.cancel(task.id)} aria-label={t("Отменить")} className="rounded p-1 text-muted hover:bg-raised hover:text-fg">
                  <X size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

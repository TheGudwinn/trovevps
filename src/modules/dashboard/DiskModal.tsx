import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Folder, Home } from "lucide-react";
import { errorMessage } from "../../api/app";
import { formatSize } from "../../api/sftp";
import { toolsApi } from "../../api/tools";
import { Button, Chip, Modal } from "../../components/ui";
import { Loading } from "../../components/Orb";
import { CLEAN_LABEL, explainPath } from "../../lib/diskInfo";
import { t } from "../../i18n";

const TONE = { safe: "ok", careful: "warn", keep: "neutral" } as const;

/** Что занимает место: по папкам, с пояснением, что это и можно ли убрать. */
export function DiskModal({ serverId, mount, usedKb, onClose }: { serverId: string; mount: string; usedKb: number; onClose: () => void }) {
  const [path, setPath] = useState(mount);
  const q = useQuery({
    queryKey: ["disk", serverId, path],
    queryFn: () => toolsApi.diskUsage(serverId, path),
    retry: false,
    staleTime: 60_000,
  });

  // du печатает и саму папку (последняя по размеру строка с тем же путём), её убираем из списка.
  const total = q.data?.find((e) => e.path === path)?.sizeKb ?? 0;
  const rows = (q.data ?? []).filter((e) => e.path !== path);
  const max = rows[0]?.sizeKb || 1;
  const crumbs = path === "/" ? [] : path.split("/").filter(Boolean);
  const info = explainPath(path);

  return (
    <Modal title={t("Что занимает место на {0}", mount)} onClose={onClose} width="max-w-3xl" footer={<Button onClick={onClose}>{t("Закрыть")}</Button>}>
      <p className="mb-4 text-sm leading-relaxed text-muted">
        
        {t("Размеры считаются по папкам внутри выбранной. Нажмите на папку, чтобы заглянуть глубже. Ничего не удаляется: это только просмотр.")}
      </p>

      <nav className="mb-4 flex flex-wrap items-center gap-1 text-sm" aria-label={t("Путь")}>
        <button className="inline-flex items-center gap-1 rounded-full bg-raised px-3 py-1 text-xs hover:bg-line" onClick={() => setPath(mount)} title={t("К началу диска")}>
          <Home size={13} />{mount}
        </button>
        {crumbs.map((c, i) => {
          const p = "/" + crumbs.slice(0, i + 1).join("/");
          if (p.length <= mount.length && mount !== "/") return null;
          return (
            <span key={p} className="inline-flex items-center gap-1">
              <ChevronRight size={13} className="text-muted" />
              <button className="rounded-full bg-raised px-3 py-1 text-xs hover:bg-line" onClick={() => setPath(p)}>{c}</button>
            </span>
          );
        })}
      </nav>

      {info && (
        <div className="mb-4 flex flex-wrap items-start gap-3 rounded-[24px] bg-raised px-4 py-3 text-sm">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{info.title}</p>
            <p className="text-muted">{info.what}</p>
            {info.tip && <p className="mt-1 text-xs text-muted">{t("Подсказка:")} {info.tip}</p>}
          </div>
          <Chip tone={TONE[info.clean]}>{CLEAN_LABEL[info.clean]}</Chip>
        </div>
      )}

      {q.isPending && <div className="flex flex-col items-center gap-1"><Loading compact text={t("Считаю размеры")} state="searching" /><p className="text-xs text-muted">{t("На больших дисках это занимает до минуты.")}</p></div>}
      {q.isError && (
        <div className="rounded-[24px] bg-danger/10 p-4 text-sm text-danger">
          {errorMessage(q.error)}
          <div className="mt-3"><Button onClick={() => q.refetch()}>{t("Повторить")}</Button></div>
        </div>
      )}
      {q.data && rows.length === 0 && <p className="text-sm text-muted">{t("Внутри нет вложенных папок. Всего здесь")} {formatSize(total * 1024)}.</p>}

      {rows.length > 0 && (
        <>
          <p className="mb-2 text-xs text-muted">
            
            {t("Всего в «{0}»: {1}", path, formatSize(total * 1024))}{path === mount && usedKb > total ? t(" · на диске занято {0} (остальное: файлы в корне, другие разделы или удалённое, но открытое программами)", formatSize(usedKb * 1024)) : ""}
          </p>
          <ul className="flex flex-col gap-1.5">
            {rows.map((e) => {
              const i = explainPath(e.path);
              const name = e.path.slice(path.length).replace(/^\//, "") || e.path;
              return (
                <li key={e.path}>
                  <button
                    onClick={() => setPath(e.path)}
                    className="group w-full rounded-[22px] px-4 py-2.5 text-left transition-colors hover:bg-raised"
                    title={t("Открыть {0}", e.path)}
                  >
                    <div className="flex items-center gap-3 text-sm">
                      <Folder size={15} className="shrink-0 text-muted" />
                      <span className="min-w-0 flex-1 truncate font-mono text-xs">{name}</span>
                      {i && <Chip tone={TONE[i.clean]} className="hidden sm:inline-flex">{CLEAN_LABEL[i.clean]}</Chip>}
                      <span className="w-20 shrink-0 text-right text-xs">{formatSize(e.sizeKb * 1024)}</span>
                    </div>
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-raised group-hover:bg-line">
                      <div className="h-full rounded-full bg-accent/80" style={{ width: `${Math.max(2, (e.sizeKb / max) * 100)}%` }} />
                    </div>
                    {i && <p className="mt-1.5 pl-7 text-xs text-muted">{i.title}: {i.what}</p>}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Modal>
  );
}

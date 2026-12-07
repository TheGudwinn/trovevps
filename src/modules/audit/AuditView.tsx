import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { errorMessage } from "../../api/app";
import { ACTION_LABELS, miscApi } from "../../api/misc";
import { Chip, Page } from "../../components/ui";
import { locale, t, tx } from "../../i18n";

export function AuditView() {
  const [onlyErrors, setOnlyErrors] = useState(false);
  const q = useQuery({ queryKey: ["audit", onlyErrors], queryFn: () => miscApi.auditList(onlyErrors), refetchInterval: 10000 });
  return (
    <Page
      title={t("Журнал действий")}
      note={t("Что приложение делало на ваших серверах. Хранится только на этом компьютере, без паролей и содержимого файлов.")}
      actions={
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-muted">
          <input type="checkbox" checked={onlyErrors} onChange={(e) => setOnlyErrors(e.target.checked)} />  {t("Только ошибки")}
        </label>
      }
    >
      {q.isError && <p className="text-sm text-danger">{errorMessage(q.error)}</p>}
      {q.data?.length === 0 && <p className="text-muted">{t("Записей пока нет.")}</p>}
      <div className="overflow-hidden rounded-[30px] bg-panel">
        <table className="w-full text-sm">
          <tbody>
            {q.data?.map((r) => (
              <tr key={r.id} className="border-b border-line/60 last:border-b-0 align-top">
                <td className="whitespace-nowrap px-5 py-3.5 text-xs text-muted">{new Date(r.ts).toLocaleString(locale())}</td>
                <td className="px-2 py-3.5 text-xs text-muted">{r.serverName ?? ""}</td>
                <td className="px-2 py-3.5">{ACTION_LABELS[r.action] ?? r.action}</td>
                <td className="max-w-md truncate px-2 py-3.5 font-mono text-xs text-muted" title={r.target ?? ""}>{r.target}</td>
                <td className="px-5 py-3 text-right" title={tx(r.error)}><Chip tone={r.result === "ok" ? "ok" : "danger"}>{r.result === "ok" ? t("ок") : tx(r.error) || t("ошибка")}</Chip></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Page>
  );
}

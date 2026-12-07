import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loading } from "../../components/Orb";
import { errorMessage } from "../../api/app";
import { miscApi } from "../../api/misc";
import { Button, Modal } from "../../components/ui";
import { t, tx } from "../../i18n";

export function SshImport({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const scan = useQuery({ queryKey: ["ssh-scan"], queryFn: miscApi.sshScan, retry: false, gcTime: 0 });
  const [chosen, setChosen] = useState<string[] | null>(null);
  const picked = chosen ?? scan.data?.map((c) => c.alias) ?? [];
  const run = useMutation({
    mutationFn: () => miscApi.sshImport(picked),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["servers"] }),
  });
  return (
    <Modal title={t("Импорт из ~/.ssh/config")} width="max-w-xl" onClose={onClose}
      footer={run.data ? <Button variant="primary" onClick={onClose}>{t("Готово")}</Button> : <><Button onClick={onClose}>{t("Отмена")}</Button><Button variant="primary" disabled={picked.length === 0 || run.isPending} onClick={() => run.mutate()}>{t("Импортировать ({0})", picked.length)}</Button></>}>
      {scan.isPending && <Loading compact text={t("Читаю файл")} />}
      {scan.isError && <p className="text-danger">{errorMessage(scan.error)}</p>}
      {scan.data?.length === 0 && <p className="text-muted">{t("Новых серверов в файле нет.")}</p>}
      {!run.data && (
        <ul className="flex flex-col gap-1">
          {scan.data?.map((c) => (
            <li key={c.alias}>
              <label className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 hover:bg-raised">
                <input type="checkbox" checked={picked.includes(c.alias)} onChange={() => setChosen(picked.includes(c.alias) ? picked.filter((a) => a !== c.alias) : [...picked, c.alias])} />
                <span className="flex-1 truncate">{c.alias}</span>
                <span className="font-mono text-xs text-muted">{c.user || "root"}@{c.host}:{c.port}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {run.isError && <p className="mt-3 text-sm text-danger">{errorMessage(run.error)}</p>}
      {run.data && (
        <div className="text-sm">
          <p className="mb-2 text-ok">{t("Добавлено серверов:")} {run.data.imported}{t(". Ключи хостов подтвердятся при первом подключении.")}</p>
          {run.data.skipped.length > 0 && (
            <>
              <p className="mb-1 text-muted">{t("Пропущено:")}</p>
              <ul className="list-disc pl-5 text-muted">{run.data.skipped.map((s) => <li key={s}>{tx(s)}</li>)}</ul>
            </>
          )}
        </div>
      )}
      {!run.data && scan.data && scan.data.length > 0 && <p className="mt-3 text-xs text-muted">{t("Нужны ключи без пароля. Ключи читаются с диска и сохраняются в Credential Manager.")}</p>}
    </Modal>
  );
}

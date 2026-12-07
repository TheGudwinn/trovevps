import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loading } from "../../components/Orb";
import { Download, FileUp, MonitorSmartphone } from "lucide-react";
import { errorMessage } from "../../api/app";
import { toolsApi } from "../../api/tools";
import { Button, Modal } from "../../components/ui";
import { t, tx } from "../../i18n";

export function DataModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [exported, setExported] = useState(false);
  const [puttyOn, setPuttyOn] = useState(false);
  const [chosen, setChosen] = useState<string[] | null>(null);

  const exp = useMutation({
    mutationFn: toolsApi.dataExport,
    onSuccess: (json) => {
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "trovevps-export.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setExported(true);
    },
  });
  const imp = useMutation({
    mutationFn: async (file: File) => toolsApi.dataImport(await file.text()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["servers"] });
      qc.invalidateQueries({ queryKey: ["snippets"] });
    },
  });
  const putty = useQuery({ queryKey: ["putty-scan"], queryFn: toolsApi.puttyScan, enabled: puttyOn, retry: false, gcTime: 0 });
  const picked = chosen ?? putty.data?.map((c) => c.alias) ?? [];
  const puttyRun = useMutation({
    mutationFn: () => toolsApi.puttyImport(picked),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["servers"] }),
  });

  return (
    <Modal title={t("Данные и перенос")} width="max-w-xl" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t("Готово")}</Button>}>
      <div className="flex flex-col gap-3 text-sm">
        <section className="rounded-[24px] bg-raised p-5">
          <h3 className="mb-1 flex items-center gap-2 font-medium"><Download size={16} />  {t("Экспорт")}</h3>
          <p className="mb-3 text-muted">{t("Серверы (адреса, теги, цепочки), общие сниппеты.")} <b className="font-medium text-fg">{t("Без паролей и ключей:")}</b>  {t("файл безопасно хранить и пересылать.")}</p>
          <Button onClick={() => exp.mutate()} disabled={exp.isPending}>{t("Сохранить файл")}</Button>
          {exported && <p className="mt-2 text-ok">{t("Файл trovevps-export.json сохранён в папку загрузок.")}</p>}
          {exp.isError && <p className="mt-2 text-danger">{errorMessage(exp.error)}</p>}
        </section>

        <section className="rounded-[24px] bg-raised p-5">
          <h3 className="mb-1 flex items-center gap-2 font-medium"><FileUp size={16} />  {t("Импорт из файла")}</h3>
          <p className="mb-3 text-muted">{t("Уже существующие серверы пропускаются. Пароль или ключ потом вводятся в форме сервера.")}</p>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && imp.mutate(e.target.files[0])} />
          <Button onClick={() => fileRef.current?.click()} disabled={imp.isPending}>{t("Выбрать файл")}</Button>
          {imp.data && <p className="mt-2 text-ok">{t("Добавлено серверов: {0}, сниппетов: {1}, пропущено: {2}.", imp.data.servers, imp.data.snippets, imp.data.skipped)}</p>}
          {imp.isError && <p className="mt-2 text-danger">{errorMessage(imp.error)}</p>}
        </section>

        <section className="rounded-[24px] bg-raised p-5">
          <h3 className="mb-1 flex items-center gap-2 font-medium"><MonitorSmartphone size={16} />  {t("Сессии PuTTY")}</h3>
          <p className="mb-3 text-muted">{t("Сохранённые сессии берутся из реестра Windows. Пароли PuTTY не хранит, их придётся ввести.")}</p>
          {!puttyOn && <Button onClick={() => setPuttyOn(true)}>{t("Найти сессии")}</Button>}
          {puttyOn && putty.isPending && <Loading compact text={t("Ищу")} state="searching" />}
          {putty.isError && <p className="text-muted">{errorMessage(putty.error)}</p>}
          {putty.data?.length === 0 && <p className="text-muted">{t("Сессий SSH не найдено.")}</p>}
          {putty.data && putty.data.length > 0 && !puttyRun.data && (
            <>
              <ul className="mb-3 flex max-h-48 flex-col gap-1 overflow-y-auto">
                {putty.data.map((c) => (
                  <li key={c.alias}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-full px-3 py-1.5 hover:bg-ink-3">
                      <input type="checkbox" checked={picked.includes(c.alias)} onChange={() => setChosen(picked.includes(c.alias) ? picked.filter((a) => a !== c.alias) : [...picked, c.alias])} />
                      <span className="flex-1 truncate">{c.alias}</span>
                      <span className="font-mono text-xs text-muted">{c.user || "root"}@{c.host}:{c.port}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <Button variant="primary" disabled={picked.length === 0 || puttyRun.isPending} onClick={() => puttyRun.mutate()}>{t("Импортировать ({0})", picked.length)}</Button>
            </>
          )}
          {puttyRun.data && (
            <div>
              <p className="text-ok">{t("Добавлено серверов:")} {puttyRun.data.imported}.</p>
              <ul className="mt-1 list-disc pl-5 text-xs text-muted">{puttyRun.data.skipped.map((s) => <li key={s}>{tx(s)}</li>)}</ul>
            </div>
          )}
          {puttyRun.isError && <p className="mt-2 text-danger">{errorMessage(puttyRun.error)}</p>}
        </section>
      </div>
    </Modal>
  );
}

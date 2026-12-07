import { useEffect, useState } from "react";
import { Loading } from "../../components/Orb";
import { useMutation } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { errorMessage } from "../../api/app";
import type { Server } from "../../api/servers";
import { toolsApi } from "../../api/tools";
import { Button, Chip, Modal } from "../../components/ui";
import { t, tx } from "../../i18n";

const TONE = { ok: "ok", warn: "warn", info: "neutral" } as const;
const LABEL = { get ok() { return t("в порядке"); }, get warn() { return t("внимание"); }, get info() { return t("к сведению"); } } as const;

export function SecurityModal({ server, onClose }: { server: Server; onClose: () => void }) {
  const check = useMutation({ mutationFn: () => toolsApi.securityCheck(server.id) });
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    check.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const warns = check.data?.filter((i) => i.status === "warn").length ?? 0;

  return (
    <Modal title={t("Безопасность: {0}", server.name)} width="max-w-2xl" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t("Закрыть")}</Button>}>
      <p className="mb-4 text-sm text-muted">{t("Приложение только читает настройки сервера и ничего не меняет. Исправления можно скопировать и выполнить в терминале самому.")}</p>
      {check.isPending && <Loading compact text={t("Проверяю настройки")} state="solving" />}
      {check.isError && <p className="text-danger">{errorMessage(check.error)}</p>}
      {check.data && (
        <>
          <p className={`mb-3 text-sm ${warns ? "text-warn" : "text-ok"}`}>{warns ? t("Стоит исправить: {0}", warns) : t("Серьёзных замечаний нет")}</p>
          <ul className="flex flex-col gap-2">
            {check.data.map((i) => (
              <li key={i.id} className="rounded-[24px] bg-raised px-5 py-4">
                <div className="mb-1 flex items-center gap-3">
                  <span className="font-medium">{tx(i.title)}</span>
                  <Chip tone={TONE[i.status]}>{LABEL[i.status]}</Chip>
                </div>
                <p className="text-sm text-muted">{tx(i.detail)}</p>
                {i.fix && (
                  <div className="mt-3 flex items-center gap-2 rounded-full bg-bg py-1.5 pl-4 pr-1.5">
                    <code className="flex-1 truncate font-mono text-xs" title={i.fix}>{i.fix}</code>
                    <button
                      aria-label={t("Скопировать команду")}
                      className="rounded-full p-2 text-muted transition-colors hover:bg-fg hover:text-bg"
                      onClick={() => {
                        navigator.clipboard?.writeText(i.fix!).catch(() => {});
                        setCopied(i.id);
                        setTimeout(() => setCopied(null), 1200);
                      }}
                    >
                      {copied === i.id ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}

import { ShieldAlert } from "lucide-react";
import { Button, Modal } from "./ui";
import { t } from "../i18n";

/** Окно подтверждения перед опасной командой. */
export function DangerConfirm({ command, reason, onCancel, onConfirm }: { command: string; reason: string; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Modal
      title={t("Точно выполнить?")}
      width="max-w-lg"
      onClose={onCancel}
      footer={
        <>
          <Button variant="primary" autoFocus onClick={onCancel}>{t("Отмена")}</Button>
          <Button variant="danger" onClick={onConfirm}>{t("Всё равно выполнить")}</Button>
        </>
      }
    >
      <div className="mb-4 flex items-start gap-3 rounded-[24px] bg-danger/10 px-4 py-3 text-sm text-danger">
        <ShieldAlert size={18} className="mt-0.5 shrink-0" />
        <span>{reason}</span>
      </div>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-[24px] bg-bg px-4 py-3 font-mono text-xs">{command}</pre>
      <p className="mt-3 text-xs text-muted">{t("Защиту можно настроить или выключить в разделе «Терминал» (значок щита).")}</p>
    </Modal>
  );
}

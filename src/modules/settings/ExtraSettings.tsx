import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Lock } from "lucide-react";
import { serversApi } from "../../api/servers";
import { Button, Card, Input } from "../../components/ui";
import { DEFAULT_ALERTS, loadAlertsCfg, saveAlertsCfg, type AlertsCfg } from "../../store/alerts";
import { hashPassword, loadLockCfg, newSalt, saveLockCfg, useLock } from "../../store/lock";
import { t } from "../../i18n";

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-[22px] px-1 py-1.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]" />
      <span className="text-sm">
        {label}
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
    </label>
  );
}

function Num({ label, value, min, max, onChange, suffix }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void; suffix: string }) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <span className="w-52 text-muted">{label}</span>
      <Input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || min)))} className="w-24" />
      <span className="text-muted">{suffix}</span>
    </label>
  );
}

export function AlertsSettings() {
  const qc = useQueryClient();
  const cfgQ = useQuery({ queryKey: ["alerts-cfg"], queryFn: loadAlertsCfg, staleTime: Infinity });
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const cfg = cfgQ.data ?? DEFAULT_ALERTS;

  function save(next: AlertsCfg) {
    qc.setQueryData(["alerts-cfg"], next);
    void saveAlertsCfg(next);
  }
  async function toggleOn(on: boolean) {
    if (on && typeof Notification !== "undefined" && Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch {
        /* без системных уведомлений остаётся значок в приложении */
      }
    }
    save({ ...cfg, on });
  }

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Bell size={18} className="text-muted" />
        <h2 className="text-base font-medium">{t("Оповещения")}</h2>
      </div>
      <p className="text-sm text-muted">{t("Приложение раз в минуту проверяет выбранные серверы и сообщает, если что-то не так. Работает, пока оно открыто.")}</p>
      <Check checked={cfg.on} onChange={toggleOn} label={t("Следить за серверами")} />
      {cfg.on && (
        <>
          <div className="flex flex-col gap-1 rounded-[22px] bg-bg p-3">
            <span className="px-1 pb-1 text-xs text-muted">{t("За какими серверами следить")}</span>
            {(servers.data ?? []).length === 0 && <span className="px-1 text-sm text-muted">{t("Серверов пока нет.")}</span>}
            {(servers.data ?? []).map((s) => (
              <Check
                key={s.id}
                checked={cfg.serverIds.includes(s.id)}
                onChange={(v) => save({ ...cfg, serverIds: v ? [...cfg.serverIds, s.id] : cfg.serverIds.filter((x) => x !== s.id) })}
                label={`${s.name} · ${s.host}`}
              />
            ))}
          </div>
          <Num label={t("Диск заполнен больше чем на")} value={cfg.disk} min={50} max={99} suffix="%" onChange={(disk) => save({ ...cfg, disk })} />
          <Num label={t("Память занята больше чем на")} value={cfg.mem} min={50} max={99} suffix="%" onChange={(mem) => save({ ...cfg, mem })} />
          <Num label={t("Проверять каждые")} value={cfg.intervalSec} min={30} max={3600} suffix={t("сек")} onChange={(intervalSec) => save({ ...cfg, intervalSec })} />
          <Check checked={cfg.notify} onChange={(notify) => save({ ...cfg, notify })} label={t("Показывать уведомление Windows")} hint={t("Если система не разрешит, тревоги останутся в колокольчике сверху.")} />
        </>
      )}
    </Card>
  );
}

export function LockSettings() {
  const qc = useQueryClient();
  const cfgQ = useQuery({ queryKey: ["lock-cfg"], queryFn: loadLockCfg, staleTime: Infinity });
  const setLocked = useLock((s) => s.setLocked);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const cfg = cfgQ.data;
  const enabled = !!cfg?.hash;

  async function enable() {
    if (pw.length < 4) return setMsg(t("Пароль короче 4 символов"));
    if (pw !== pw2) return setMsg(t("Пароли не совпадают"));
    const salt = newSalt();
    const next = { hash: await hashPassword(pw, salt), salt, minutes: cfg?.minutes ?? 10 };
    await saveLockCfg(next);
    qc.setQueryData(["lock-cfg"], next);
    setPw("");
    setPw2("");
    setMsg(t("Блокировка включена"));
  }
  async function disable() {
    const next = { hash: null, salt: null, minutes: cfg?.minutes ?? 10 };
    await saveLockCfg(next);
    qc.setQueryData(["lock-cfg"], next);
    setLocked(false);
    setMsg(null);
  }
  async function setMinutes(minutes: number) {
    if (!cfg) return;
    const next = { ...cfg, minutes };
    await saveLockCfg(next);
    qc.setQueryData(["lock-cfg"], next);
  }

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Lock size={18} className="text-muted" />
        <h2 className="text-base font-medium">{t("Блокировка приложения")}</h2>
      </div>
      <p className="text-sm text-muted">{t("Окно закрывается экраном с паролем при запуске и после простоя. Это защита от чужих глаз за вашим компьютером, а не шифрование: сами доступы лежат в хранилище Windows.")}</p>
      {enabled ? (
        <>
          <Num label={t("Блокировать после простоя")} value={cfg?.minutes ?? 10} min={0} max={240} suffix={t("мин (0 — не блокировать)")} onChange={setMinutes} />
          <div className="flex gap-2">
            <Button onClick={() => setLocked(true)}>{t("Заблокировать сейчас")}</Button>
            <Button variant="danger" onClick={disable}>{t("Отключить блокировку")}</Button>
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={t("Новый пароль")} aria-label={t("Новый пароль")} className="max-w-xs" />
          <Input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder={t("Повторите пароль")} aria-label={t("Повторите пароль")} className="max-w-xs" />
          <div><Button variant="primary" onClick={enable}>{t("Включить блокировку")}</Button></div>
        </div>
      )}
      {msg && <p className="text-sm text-muted">{msg}</p>}
    </Card>
  );
}

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { Button, Input } from "../../components/ui";
import { hashPassword, loadLockCfg, useLock } from "../../store/lock";
import { t } from "../../i18n";

/** Включает блокировку при запуске и после простоя. */
export function useAutoLock() {
  const cfg = useQuery({ queryKey: ["lock-cfg"], queryFn: loadLockCfg, staleTime: Infinity });
  const setLocked = useLock((s) => s.setLocked);
  const started = useRef(false);
  const c = cfg.data;

  useEffect(() => {
    if (c?.hash && !started.current) setLocked(true);
    if (c) started.current = true;
    if (c && !c.hash) setLocked(false);
  }, [c, setLocked]);

  useEffect(() => {
    if (!c?.hash || !c.minutes) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setLocked(true), c.minutes * 60_000);
    };
    const evs = ["mousemove", "keydown", "mousedown", "wheel"] as const;
    evs.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      evs.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [c, setLocked]);
}

export function LockButton() {
  const cfg = useQuery({ queryKey: ["lock-cfg"], queryFn: loadLockCfg, staleTime: Infinity });
  const setLocked = useLock((s) => s.setLocked);
  if (!cfg.data?.hash) return null;
  return (
    <button className="top-sftp" onClick={() => setLocked(true)} title={t("Заблокировать")} aria-label={t("Заблокировать")}>
      <Lock size={15} />
    </button>
  );
}

export function LockScreen() {
  const locked = useLock((s) => s.locked);
  const setLocked = useLock((s) => s.setLocked);
  const cfg = useQuery({ queryKey: ["lock-cfg"], queryFn: loadLockCfg, staleTime: Infinity });
  const [pw, setPw] = useState("");
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (locked) {
      setPw("");
      setErr(false);
      setTimeout(() => input.current?.focus(), 50);
    }
  }, [locked]);

  if (!locked || !cfg.data?.hash) return null;
  const c = cfg.data;

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const h = await hashPassword(pw, c.salt ?? "");
    setBusy(false);
    if (h === c.hash) setLocked(false);
    else {
      setErr(true);
      setPw("");
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-bg/90 backdrop-blur-2xl" role="dialog" aria-modal="true" aria-label={t("Приложение заблокировано")}>
      <form onSubmit={unlock} className="flex w-80 flex-col items-center gap-4 rounded-[40px] bg-panel p-8">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-raised">
          <Lock size={22} />
        </span>
        <h1 className="text-lg font-semibold">{t("Приложение заблокировано")}</h1>
        <Input ref={input} type="password" value={pw} onChange={(e) => { setPw(e.target.value); setErr(false); }} placeholder={t("Пароль")} aria-label={t("Пароль")} className="w-full" />
        {err && <p className="text-sm text-danger">{t("Неверный пароль")}</p>}
        <Button type="submit" variant="primary" busy={busy} className="w-full" disabled={!pw}>{t("Разблокировать")}</Button>
      </form>
    </div>
  );
}

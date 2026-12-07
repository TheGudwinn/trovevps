import { useEffect, useMemo, useState } from "react";
import { Loading } from "../../components/Orb";
import { useQuery } from "@tanstack/react-query";
import { Check, RefreshCw, ShieldAlert, Wand2 } from "lucide-react";
import { errorMessage } from "../../api/app";
import { serversApi } from "../../api/servers";
import { ServerSelect } from "../../components/ServerSelect";
import { Button, Card, Chip, Input, Modal, Page, Textarea } from "../../components/ui";
import { run } from "../../lib/remote";
import { isPublicKey, parsePorts, parseScan, SCAN_CMD, stepScript, wrap, type ScanState, type StepId } from "../../lib/setup";
import { t } from "../../i18n";

interface StepDef {
  id: StepId;
  title: string;
  hint: string;
  done: (s: ScanState) => boolean;
  /** почему нельзя применить сейчас */
  blocked?: (s: ScanState, key: string) => string | null;
  timeout?: number;
}

const STEPS: StepDef[] = [
  {
    id: "key",
    get title() { return t("Добавить SSH-ключ"); },
    get hint() { return t("Вставьте публичный ключ (строка, начинающаяся с ssh-ed25519 или ssh-rsa). Он попадёт в ~/.ssh/authorized_keys."); },
    done: (s) => s.keys > 0,
    blocked: (_s, key) => (isPublicKey(key) ? null : t("Вставьте корректный публичный ключ")),
  },
  {
    id: "update",
    get title() { return t("Обновить систему"); },
    get hint() { return t("apt update и upgrade. Может занять несколько минут."); },
    done: (s) => s.pending === 0,
    timeout: 600,
  },
  {
    id: "ufw",
    get title() { return t("Включить файрвол (ufw)"); },
    get hint() { return t("Откроются SSH-порт (он определяется сам), 80 и 443, остальное закроется."); },
    done: (s) => s.ufw === "active",
  },
  {
    id: "fail2ban",
    get title() { return t("Защита от подбора паролей (fail2ban)"); },
    get hint() { return t("Банит адреса, которые много раз ошиблись при входе по SSH."); },
    done: (s) => s.fail2ban,
    timeout: 300,
  },
  {
    id: "auto",
    get title() { return t("Автообновления безопасности"); },
    get hint() { return t("Сервер сам ставит срочные обновления безопасности."); },
    done: (s) => s.unattended,
    timeout: 300,
  },
  {
    id: "swap",
    get title() { return t("Файл подкачки (swap)"); },
    get hint() { return t("Помогает на маленьких серверах, когда не хватает памяти. Создаётся /swapfile."); },
    done: (s) => s.swapMb > 0,
    timeout: 120,
  },
  {
    id: "nopass",
    get title() { return t("Отключить вход по паролю"); },
    get hint() { return t("Войти можно будет только по ключу. Это самая сильная защита от взлома, но ошибка закроет вам доступ."); },
    done: (s) => !s.passAuth,
    blocked: (s) => (s.keys > 0 ? null : t("Сначала добавьте SSH-ключ: без него вы потеряете доступ")),
  },
];

export function SetupView() {
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [serverId, setServerId] = useState<string | null>(null);
  const [scan, setScan] = useState<ScanState | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<StepId | "scan" | null>(null);
  const [key, setKey] = useState("");
  const [ports, setPorts] = useState("");
  const [swapGb, setSwapGb] = useState("1");
  const [picked, setPicked] = useState<Set<StepId>>(new Set());
  const [log, setLog] = useState<{ title: string; ok: boolean; out: string }[]>([]);
  const [confirm, setConfirm] = useState<StepId[] | null>(null);

  useEffect(() => {
    if (!serverId && servers.data?.[0]) setServerId(servers.data[0].id);
  }, [servers.data, serverId]);

  async function rescan() {
    if (!serverId) return;
    setBusy("scan");
    setErr("");
    try {
      const r = await run(serverId, SCAN_CMD, 40);
      if (r.error) setErr(r.error);
      else setScan(parseScan(r.stdout));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  useEffect(() => {
    setScan(null);
    setLog([]);
    setPicked(new Set());
    void rescan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId]);

  const extraPorts = useMemo(() => parsePorts(ports), [ports]);
  const blockedReason = (st: StepDef): string | null => {
    if (!scan) return null;
    if (!scan.apt) return t("Мастер умеет работать только с Debian и Ubuntu (apt)");
    if (!scan.root) return t("Нужен root или sudo без пароля. Зайдите на сервер под root.");
    if (st.id === "ufw" && extraPorts === null) return t("Проверьте список портов");
    return st.blocked?.(scan, key) ?? null;
  };

  async function apply(ids: StepId[]) {
    if (!serverId || !scan) return;
    for (const id of ids) {
      const st = STEPS.find((x) => x.id === id)!;
      setBusy(id);
      const script = stepScript(id, { sshPort: scan.sshPort, ports: extraPorts ?? [], key, swapGb: Number(swapGb) || 1 });
      let ok = false;
      let out = "";
      try {
        const r = await run(serverId, wrap(script, scan.root), st.timeout ?? 60);
        ok = r.ok;
        out = (r.error ?? (r.stdout + r.stderr)).trim();
      } catch (e) {
        out = errorMessage(e);
      }
      setLog((l) => [...l, { title: st.title, ok, out: out.split("\n").slice(-12).join("\n") }]);
      if (!ok) break; // дальше не идём: следующий шаг может зависеть от этого
    }
    setBusy(null);
    setPicked(new Set());
    await rescan();
  }

  function request(ids: StepId[]) {
    if (ids.includes("nopass")) setConfirm(ids);
    else void apply(ids);
  }

  const pickable = STEPS.filter((s) => scan && !s.done(scan) && !blockedReason(s));
  const order = STEPS.map((s) => s.id);
  const selected = order.filter((id) => picked.has(id));

  return (
    <Page
      title={t("Настройка сервера")}
      note={t("Пошаговая настройка нового сервера на Debian или Ubuntu: безопасный вход, файрвол, обновления. Каждый шаг можно применить отдельно, состояние проверяется заново после каждого.")}
      actions={
        <>
          <ServerSelect servers={servers.data} value={serverId} onChange={setServerId} />
          <Button onClick={() => void rescan()} busy={busy === "scan"}>
            <RefreshCw size={15} />
            {t("Проверить заново")}
          </Button>
        </>
      }
    >
      {err && <p className="text-sm text-danger">{err}</p>}
      {!scan && busy === "scan" && <Loading text={t("Проверяю сервер")} state="searching" />}
      {scan && (
        <>
          <div className="flex flex-wrap gap-2">
            <Chip tone={scan.root ? "ok" : "warn"}>{scan.root ? t("root") : t("не root")}</Chip>
            <Chip>{t("SSH-порт {0}", scan.sshPort)}</Chip>
            <Chip>{t("ключей: {0}", scan.keys)}</Chip>
            {scan.pending > 0 && <Chip tone="warn">{t("обновлений: {0}", scan.pending)}</Chip>}
          </div>
          <ul className="flex flex-col gap-3">
            {STEPS.map((st) => {
              const done = st.done(scan);
              const why = done ? null : blockedReason(st);
              return (
                <li key={st.id}>
                  <Card className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="checkbox"
                        aria-label={st.title}
                        disabled={done || !!why || busy !== null}
                        checked={picked.has(st.id)}
                        onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(st.id); else n.delete(st.id); return n; })}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-medium">{st.title}</span>
                          {done && <Chip tone="ok"><Check size={12} />{t("готово")}</Chip>}
                        </div>
                        <span className="text-sm text-muted">{st.hint}</span>
                        {why && !done && <span className="text-xs text-warn">{why}</span>}
                      </div>
                      <Button onClick={() => request([st.id])} disabled={done || !!why || busy !== null} busy={busy === st.id}>
                        {t("Применить")}
                      </Button>
                    </div>
                    {st.id === "key" && !done && (
                      <Textarea value={key} onChange={(e) => setKey(e.target.value)} rows={3} placeholder="ssh-ed25519 AAAA… user@pc" aria-label={t("Публичный ключ")} />
                    )}
                    {st.id === "ufw" && !done && (
                      <Input value={ports} onChange={(e) => setPorts(e.target.value)} placeholder={t("Дополнительные порты через запятую, например 3000, 8080")} aria-label={t("Дополнительные порты")} />
                    )}
                    {st.id === "swap" && !done && (
                      <label className="flex items-center gap-3 text-sm text-muted">
                        {t("Размер, ГБ")}
                        <Input type="number" min={1} max={16} value={swapGb} onChange={(e) => setSwapGb(e.target.value)} className="w-24!" />
                      </label>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={selected.length === 0 || busy !== null} onClick={() => request(selected)}>
              <Wand2 size={15} />
              {t("Применить выбранное ({0})", selected.length)}
            </Button>
            <Button disabled={pickable.length === 0 || busy !== null} onClick={() => setPicked(new Set(pickable.filter((s) => s.id !== "nopass").map((s) => s.id)))}>
              {t("Выбрать всё, кроме отключения пароля")}
            </Button>
          </div>
        </>
      )}
      {log.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-base font-medium">{t("Ход выполнения")}</h2>
          {log.map((l, i) => (
            <Card key={i} className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                <span className={`h-2 w-2 rounded-full ${l.ok ? "bg-ok" : "bg-danger"}`} />
                {l.title}
              </div>
              {l.out && <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-[20px] bg-bg px-4 py-3 font-mono text-xs">{l.out}</pre>}
            </Card>
          ))}
        </div>
      )}
      {confirm && (
        <Modal
          title={t("Отключить вход по паролю?")}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <Button variant="primary" onClick={() => setConfirm(null)}>{t("Отмена")}</Button>
              <Button variant="danger" onClick={() => { const ids = confirm; setConfirm(null); void apply(ids); }}>{t("Отключить")}</Button>
            </>
          }
        >
          <div className="flex items-start gap-3 rounded-[24px] bg-danger/10 px-4 py-3 text-sm text-danger">
            <ShieldAlert size={18} className="mt-0.5 shrink-0" />
            <span>{t("После этого на сервер можно войти только по SSH-ключу. Убедитесь, что вы уже заходили по этому ключу из другой сессии. Эту сессию не закрывайте, пока не проверите вход.")}</span>
          </div>
        </Modal>
      )}
    </Page>
  );
}

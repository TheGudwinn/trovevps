import { useEffect, useMemo, useState } from "react";
import { Loading } from "../../components/Orb";
import { useQuery } from "@tanstack/react-query";
import { Download, Globe, Lock, RefreshCw, RotateCw, ShieldCheck } from "lucide-react";
import { errorMessage } from "../../api/app";
import { serversApi } from "../../api/servers";
import { ServerSelect } from "../../components/ServerSelect";
import { Button, Card, Chip, Field, Input, Page } from "../../components/ui";
import {
  DOMAINS_SCAN, INSTALL_CERTBOT, RENEW_SCRIPT, RENEW_TEST_SCRIPT, daysLeft, dnsScript, isEmail, issueScript, parseDomains, parseDomainsScan, uncovered,
  type DomainsScan,
} from "../../lib/domains";
import { run } from "../../lib/remote";
import { locale, t } from "../../i18n";

type Dns = { domain: string; ip: string }[];

export function DomainsView() {
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [serverId, setServerId] = useState<string | null>(null);
  const [scan, setScan] = useState<DomainsScan | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [domains, setDomains] = useState("");
  const [email, setEmail] = useState("");
  const [tos, setTos] = useState(false);
  const [redirect, setRedirect] = useState(true);
  const [dns, setDns] = useState<Dns | null>(null);
  const [out, setOut] = useState<{ title: string; ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!serverId && servers.data?.[0]) setServerId(servers.data[0].id);
  }, [servers.data, serverId]);

  async function rescan() {
    if (!serverId) return;
    setBusy("scan");
    setErr("");
    try {
      const r = await run(serverId, DOMAINS_SCAN, 40);
      if (r.error) setErr(r.error);
      else setScan(parseDomainsScan(r.stdout));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }
  useEffect(() => {
    setScan(null);
    setOut(null);
    setDns(null);
    void rescan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId]);

  const parsed = useMemo(() => (domains.trim() ? parseDomains(domains) : []), [domains]);
  const missing = useMemo(() => (scan ? uncovered(scan.sites, scan.certs) : []), [scan]);

  async function exec(key: string, title: string, cmd: string, timeout: number) {
    if (!serverId) return;
    setBusy(key);
    setOut(null);
    try {
      const r = await run(serverId, cmd, timeout);
      setOut({ title, ok: r.ok, text: (r.error ?? r.stdout + r.stderr).trim().split("\n").slice(-25).join("\n") });
    } catch (e) {
      setOut({ title, ok: false, text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
    await rescan();
  }

  async function checkDns() {
    if (!serverId || !parsed || parsed.length === 0) return;
    setBusy("dns");
    try {
      const res: Dns = [];
      for (const d of parsed) {
        const r = await run(serverId, dnsScript(d), 15);
        res.push({ domain: d, ip: r.stdout.trim() });
      }
      setDns(res);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const badDns = dns?.filter((x) => scan?.ip && x.ip !== scan.ip) ?? [];
  const canIssue = !!scan?.certbot && !!parsed && parsed.length > 0 && isEmail(email) && tos && busy === null;
  const fmt = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" });

  return (
    <Page
      title={t("Домены и SSL")}
      note={t("Сертификаты Let's Encrypt через certbot: что выпущено, сколько осталось, выпуск и продление. Нужен nginx (или свободный порт 80) и домен, который уже указывает на сервер.")}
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
            <Chip>{scan.ip ? t("IP сервера {0}", scan.ip) : t("IP не определён")}</Chip>
            <Chip tone={scan.certbot ? "ok" : "warn"}>{scan.certbot ? "certbot" : t("certbot не установлен")}</Chip>
            <Chip tone={scan.nginx ? "ok" : "neutral"}>{scan.nginx ? "nginx" : t("nginx не найден")}</Chip>
            {scan.certbot && <Chip tone={scan.timer ? "ok" : "warn"}>{scan.timer ? t("автопродление включено") : t("автопродление не найдено")}</Chip>}
          </div>

          {!scan.certbot && (
            <Card className="flex flex-wrap items-center gap-4">
              <div className="min-w-0 flex-1 text-sm">
                <div className="text-base font-medium">{t("Установить certbot")}</div>
                <span className="text-muted">{t("Поставится certbot и модуль для nginx. Нужен root и Debian или Ubuntu.")}</span>
              </div>
              <Button variant="primary" busy={busy === "install"} disabled={busy !== null || !scan.root} onClick={() => void exec("install", t("Установка certbot"), INSTALL_CERTBOT, 300)}>
                <Download size={15} />
                {t("Установить")}
              </Button>
            </Card>
          )}

          <h2 className="text-base font-medium">{t("Сертификаты")}</h2>
          {scan.certs.length === 0 ? (
            <p className="text-sm text-muted">{t("Сертификатов пока нет.")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {scan.certs.map((c) => {
                const d = daysLeft(c.endMs);
                const tone = d === null ? "neutral" : d < 5 ? "danger" : d < 14 ? "warn" : "ok";
                return (
                  <li key={c.name}>
                    <Card className="flex flex-wrap items-center gap-4">
                      <Lock size={18} className={tone === "ok" ? "text-ok" : tone === "neutral" ? "text-muted" : tone === "warn" ? "text-warn" : "text-danger"} />
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="truncate text-base font-medium">{c.name}</span>
                        <span className="truncate text-xs text-muted">{c.names.join(", ")}</span>
                      </div>
                      <Chip tone={tone}>{d === null ? t("срок неизвестен") : d < 0 ? t("истёк {0} дн. назад", -d) : t("осталось {0} дн.", d)}</Chip>
                      {c.endMs && <span className="text-xs text-muted">{t("до {0}", fmt(c.endMs))}</span>}
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
          {scan.certbot && scan.certs.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Button busy={busy === "renew"} disabled={busy !== null} onClick={() => void exec("renew", t("Продление"), RENEW_SCRIPT, 300)}>
                <RotateCw size={15} />
                {t("Продлить сейчас")}
              </Button>
              <Button busy={busy === "test"} disabled={busy !== null} onClick={() => void exec("test", t("Проверка продления"), RENEW_TEST_SCRIPT, 300)}>
                <ShieldCheck size={15} />
                {t("Проверить продление")}
              </Button>
            </div>
          )}

          {missing.length > 0 && (
            <>
              <h2 className="mt-2 text-base font-medium">{t("Домены в nginx без сертификата")}</h2>
              <div className="flex flex-wrap gap-2">
                {missing.map((m) => (
                  <button key={m} onClick={() => setDomains((d) => (d.split(/[\s,]+/).includes(m) ? d : d ? `${d}, ${m}` : m))} className="rounded-full bg-panel px-4 py-2 text-sm transition-colors hover:bg-raised" title={t("Добавить в форму выпуска")}>
                    <Globe size={13} className="mr-1.5 inline text-muted" />
                    {m}
                  </button>
                ))}
              </div>
            </>
          )}

          {scan.certbot && (
            <Card className="flex flex-col gap-4">
              <h2 className="text-base font-medium">{t("Выпустить сертификат")}</h2>
              <Field label={t("Домены")} hint={t("Через запятую. Например: example.com, www.example.com")}>
                {(id) => <Input id={id} value={domains} onChange={(e) => { setDomains(e.target.value); setDns(null); }} placeholder="example.com, www.example.com" />}
              </Field>
              {parsed === null && <p className="-mt-2 text-xs text-danger">{t("Проверьте домены: допустимы только настоящие имена вроде example.com")}</p>}
              <Field label="Email" hint={t("Let's Encrypt пришлёт сюда предупреждение, если продление не сработает.")}>
                {(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />}
              </Field>
              <label className="flex cursor-pointer items-start gap-3 text-sm">
                <input type="checkbox" checked={tos} onChange={(e) => setTos(e.target.checked)} className="mt-1 h-4 w-4 accent-[var(--accent)]" />
                <span>{t("Принимаю условия использования Let's Encrypt")}</span>
              </label>
              {scan.nginx ? (
                <label className="flex cursor-pointer items-start gap-3 text-sm">
                  <input type="checkbox" checked={redirect} onChange={(e) => setRedirect(e.target.checked)} className="mt-1 h-4 w-4 accent-[var(--accent)]" />
                  <span>{t("Перенаправлять http на https")}</span>
                </label>
              ) : (
                <p className="text-xs text-warn">{t("nginx не найден: сертификат будет выпущен отдельным сервером на порту 80, он должен быть свободен.")}</p>
              )}
              {dns && (
                <ul className="flex flex-col gap-1 text-sm">
                  {dns.map((x) => {
                    const ok = !!scan.ip && x.ip === scan.ip;
                    return (
                      <li key={x.domain} className={ok ? "text-ok" : "text-warn"}>
                        {x.domain}: {x.ip ? (ok ? t("указывает на этот сервер") : t("указывает на {0}, а сервер {1}", x.ip, scan.ip || "?")) : t("DNS-запись не найдена")}
                      </li>
                    );
                  })}
                </ul>
              )}
              {badDns.length > 0 && <p className="text-xs text-warn">{t("Пока домен смотрит не на этот сервер, Let's Encrypt откажет. Поправьте A-запись у регистратора и подождите обновления DNS.")}</p>}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void checkDns()} busy={busy === "dns"} disabled={busy !== null || !parsed || parsed.length === 0}>
                  {t("Проверить DNS")}
                </Button>
                <Button
                  variant="primary"
                  busy={busy === "issue"}
                  disabled={!canIssue}
                  onClick={() => parsed && void exec("issue", t("Выпуск сертификата"), issueScript({ domains: parsed, email, redirect, nginx: scan.nginx }), 300)}
                >
                  <Lock size={15} />
                  {t("Выпустить")}
                </Button>
              </div>
            </Card>
          )}
        </>
      )}
      {out && (
        <Card className="flex flex-col gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <span className={`h-2 w-2 rounded-full ${out.ok ? "bg-ok" : "bg-danger"}`} />
            {out.title}
          </div>
          {out.text && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-[20px] bg-bg px-4 py-3 font-mono text-xs">{out.text}</pre>}
        </Card>
      )}
    </Page>
  );
}

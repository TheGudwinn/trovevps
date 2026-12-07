import { useEffect, useState } from "react";
import { Loading, Orb } from "../../components/Orb";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Info, OctagonAlert, Sparkles, Stethoscope } from "lucide-react";
import { errorMessage } from "../../api/app";
import { serversApi } from "../../api/servers";
import { ServerSelect } from "../../components/ServerSelect";
import { Button, Card, Empty, Page } from "../../components/ui";
import { DIAG_SCRIPT, analyze, parseFacts, reportForAi, type Facts, type Finding, type Severity } from "../../lib/diagnose";
import { run } from "../../lib/remote";
import { useUi } from "../../store/ui";
import { t } from "../../i18n";

const ICON: Record<Severity, typeof Info> = { bad: OctagonAlert, warn: AlertTriangle, info: Info, ok: CheckCircle2 };
const COLOR: Record<Severity, string> = { bad: "text-danger", warn: "text-warn", info: "text-muted", ok: "text-ok" };

export function DiagnoseView() {
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [serverId, setServerId] = useState<string | null>(null);
  const [facts, setFacts] = useState<Facts | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const setActive = useUi((s) => s.setActive);
  const setAiAsk = useUi((s) => s.setAiAsk);

  useEffect(() => {
    if (!serverId && servers.data?.[0]) setServerId(servers.data[0].id);
  }, [servers.data, serverId]);
  useEffect(() => {
    setFacts(null);
    setFindings([]);
    setErr("");
  }, [serverId]);

  async function start() {
    if (!serverId) return;
    setBusy(true);
    setErr("");
    try {
      const r = await run(serverId, DIAG_SCRIPT, 60);
      if (r.error) throw new Error(r.error);
      const f = parseFacts(r.stdout);
      setFacts(f);
      setFindings(analyze(f));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function askAi() {
    if (!serverId || !facts) return;
    const report = reportForAi(facts, findings, (ru, a) => t(ru, ...a));
    setAiAsk({ serverId, text: t("Вот результат диагностики сервера. Объясни по порядку, что тут серьёзно, и предложи, как исправить:\n{0}", report) });
    setActive("ai");
  }

  const hasProblems = findings.some((x) => x.sev === "bad" || x.sev === "warn");

  return (
    <Page
      title={t("Диагностика")}
      note={t("Быстрая проверка здоровья сервера: диск, память, нагрузка, упавшие службы, ошибки в журнале, подбор паролей. Ничего не меняет, только читает.")}
      actions={
        <>
          <ServerSelect servers={servers.data} value={serverId} onChange={setServerId} />
          <Button variant="primary" onClick={() => void start()} busy={busy} disabled={!serverId}>
            <Stethoscope size={15} />
            {facts ? t("Проверить ещё раз") : t("Запустить")}
          </Button>
        </>
      }
    >
      {err && <p className="text-sm text-danger">{err}</p>}
      {!facts && !busy && !err && <Empty icon={<Orb size={64} state="listening" />} title={t("Нажмите «Запустить»")} />}
      {busy && <Loading text={t("Проверяю сервер")} state="searching" />}
      {facts && !busy && (
        <>
          <ul className="flex flex-col gap-3">
            {findings.map((x, i) => {
              const Icon = ICON[x.sev];
              return (
                <li key={i}>
                  <Card className="flex items-start gap-3 py-4">
                    <Icon size={18} className={`mt-0.5 shrink-0 ${COLOR[x.sev]}`} />
                    <span className="text-sm">{t(x.ru, ...x.args)}</span>
                  </Card>
                </li>
              );
            })}
          </ul>
          {facts.errors.length > 0 && (
            <Card className="flex flex-col gap-2">
              <h2 className="text-base font-medium">{t("Последние ошибки в журнале")}</h2>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-[20px] bg-bg px-4 py-3 font-mono text-xs">{facts.errors.join("\n")}</pre>
            </Card>
          )}
          {facts.top.length > 0 && (
            <Card className="flex flex-col gap-2">
              <h2 className="text-base font-medium">{t("Что грузит сервер")}</h2>
              <ul className="flex flex-col gap-1 font-mono text-xs text-muted">
                {facts.top.map((p, i) => (
                  <li key={i}>{p.name} · CPU {p.cpu}% · {t("память")} {p.mem}%</li>
                ))}
              </ul>
            </Card>
          )}
          {hasProblems && (
            <div>
              <Button onClick={askAi}>
                <Sparkles size={15} />
                {t("Разобрать с ИИ")}
              </Button>
            </div>
          )}
        </>
      )}
    </Page>
  );
}

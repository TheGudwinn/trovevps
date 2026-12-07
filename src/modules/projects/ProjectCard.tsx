import { useState } from "react";
import { Bot, Box, ExternalLink, FolderOpen, Globe, Lock, Play, RotateCw, ScrollText, Server, Sparkles, Square, TriangleAlert } from "lucide-react";
import { formatSize } from "../../api/sftp";
import type { ServiceKind } from "../../api/tools";
import { Chip } from "../../components/ui";
import type { Card, CardKind, HealthInfo } from "../../lib/projectsModel";
import { cardDomains, severity } from "../../lib/projectsModel";
import { t } from "../../i18n";

const KIND_LABEL: Record<CardKind, string> = { get site() { return t("Сайт"); }, get bot() { return t("Бот"); }, container: "Docker", get service() { return t("Служба"); }, get folder() { return t("Папка"); } };
const kb = (n: number | null | undefined) => (n == null ? "" : formatSize(n * 1024));
const running = (s: string) => s === "active" || s === "online";
const portNum = (a: string) => a.slice(a.lastIndexOf(":") + 1);

export interface EntityRef {
  kind: ServiceKind;
  name: string;
  /** Как показать пользователю: «служба nginx», «контейнер web». */
  label: string;
}

function IconBtn({ label, onClick, children, tone }: { label: string; onClick: () => void; children: React.ReactNode; tone?: "danger" }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-line ${tone === "danger" ? "hover:text-danger" : "hover:text-fg"}`}
    >
      {children}
    </button>
  );
}

function Pill({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-raised px-3.5 text-xs font-medium transition-colors hover:bg-line">
      {children}
    </button>
  );
}

function Entity({
  icon,
  title,
  sub,
  state,
  stateOk,
  right,
  on,
}: {
  icon: React.ReactNode;
  title: string;
  sub?: string;
  state: string;
  stateOk: boolean;
  right?: string;
  on?: { logs: () => void; restart: () => void; toggle: () => void };
}) {
  return (
    <div className="flex items-center gap-3 rounded-[18px] bg-bg/60 py-1.5 pl-3 pr-1.5">
      <span className="text-muted">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 text-sm">
          <span className="truncate">{title}</span>
          <Chip tone={stateOk ? "ok" : "danger"}>{state}</Chip>
          {right && <span className="text-xs text-muted">{right}</span>}
        </div>
        {sub && <div className="truncate font-mono text-[11px] text-muted">{sub}</div>}
      </div>
      {on && (
        <div className="flex shrink-0 items-center">
          <IconBtn label={t("Логи")} onClick={on.logs}><ScrollText size={15} /></IconBtn>
          <IconBtn label={t("Перезапустить")} onClick={on.restart}><RotateCw size={15} /></IconBtn>
          <IconBtn label={stateOk ? t("Остановить") : t("Запустить")} onClick={on.toggle} tone={stateOk ? "danger" : undefined}>
            {stateOk ? <Square size={14} /> : <Play size={14} />}
          </IconBtn>
        </div>
      )}
    </div>
  );
}

export function ProjectCard({
  card,
  health,
  onAction,
  onLogs,
  onSite,
  onFolder,
  onAsk,
}: {
  card: Card;
  health: Map<string, HealthInfo>;
  onAction: (e: EntityRef, action: "restart" | "stop" | "start") => void;
  onLogs: (e: EntityRef) => void;
  onSite: (url: string) => void;
  onFolder: (path: string) => void;
  onAsk: (card: Card) => void;
}) {
  const sev = severity(card);
  const domains = cardDomains(card);
  const [all, setAll] = useState(false);
  const LIM = 3;
  const shown = all ? domains : domains.slice(0, LIM);
  const portList = [...new Set(card.ports.map((p) => portNum(p.port)))];

  return (
    <article className="flex flex-col gap-3 rounded-[28px] bg-panel p-4">
      <header className="flex items-start gap-3">
        <span
          className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${sev === 2 ? "bg-danger shadow-[0_0_10px_rgb(255_90_90/0.5)]" : sev === 1 ? "bg-warn" : "bg-ok"}`}
          aria-label={sev === 2 ? t("Есть проблема") : sev === 1 ? t("Есть замечания") : t("Всё в порядке")}
        />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-medium">{card.name}</h3>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {card.kinds.map((k) => (
              <Chip key={k}>{KIND_LABEL[k]}</Chip>
            ))}
            {card.folder?.git && <Chip>git</Chip>}
          </div>
        </div>
        {card.sizeKb != null && <span className="shrink-0 text-sm text-muted">{kb(card.sizeKb)}</span>}
      </header>

      {domains.length > 0 && (
        <ul className="flex flex-col gap-1">
          {shown.map(({ n, ssl }) => {
            const h = health.get(n);
            return (
              <li key={n} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-sm">
                <Globe size={14} className="text-muted" />
                <span className="min-w-0 truncate">{n}</span>
                {ssl ? <Chip tone="ok"><Lock size={11} />HTTPS</Chip> : <Chip tone="warn">{t("без HTTPS")}</Chip>}
                {h?.code != null && <Chip tone={h.code < 400 ? "ok" : h.code < 500 ? "warn" : "danger"}>{h.code}</Chip>}
                {h?.days != null && <span className={`text-xs ${h.days < 14 ? "text-warn" : "text-muted"}`}>{t("сертификат ещё {0} дн.", h.days)}</span>}
              </li>
            );
          })}
          {domains.length > LIM && (
            <li>
              <button onClick={() => setAll(!all)} className="rounded-full px-2 py-1 text-xs text-muted transition-colors hover:bg-raised hover:text-fg">
                {all ? t("Свернуть") : t("Ещё {0}", domains.length - LIM)}
              </button>
            </li>
          )}
        </ul>
      )}

      {(card.services.length > 0 || card.containers.length > 0) && (
        <div className="flex flex-col gap-1.5">
          {card.services.map((s) => {
            const ref: EntityRef = { kind: s.source, name: s.name, label: t("служба {0}", s.name) };
            const ok = running(s.active);
            return (
              <Entity
                key={`${s.source}-${s.name}`}
                icon={<Server size={14} />}
                title={s.name}
                sub={s.exec ?? undefined}
                state={s.active || t("неизвестно")}
                stateOk={ok}
                right={s.memMb != null ? t("{0} МБ", s.memMb) : undefined}
                on={{ logs: () => onLogs(ref), restart: () => onAction(ref, "restart"), toggle: () => onAction(ref, ok ? "stop" : "start") }}
              />
            );
          })}
          {card.containers.map((c) => {
            const ref: EntityRef = { kind: "docker", name: c.name, label: t("контейнер {0}", c.name) };
            const ok = c.status.startsWith("Up");
            return (
              <Entity
                key={c.name}
                icon={<Box size={14} />}
                title={c.name}
                sub={c.image}
                state={c.status}
                stateOk={ok}
                right={c.size.split(" (")[0] || undefined}
                on={{ logs: () => onLogs(ref), restart: () => onAction(ref, "restart"), toggle: () => onAction(ref, ok ? "stop" : "start") }}
              />
            );
          })}
        </div>
      )}

      {(card.folder || portList.length > 0) && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 font-mono text-[11px] text-muted">
          {card.folder && <span className="truncate">{card.folder.path}</span>}
          {portList.length > 0 && <span>{t("порты")} {portList.join(", ")}</span>}
        </p>
      )}

      {card.problems.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t("Замечания")}>
          {card.problems.map((p, i) => (
            <li key={i}>
              <Chip tone={p.tone} className="h-auto min-h-6 whitespace-normal py-1"><TriangleAlert size={12} className="shrink-0" />{p.text}</Chip>
            </li>
          ))}
        </ul>
      )}

      <footer className="flex flex-wrap gap-1.5 pt-0.5">
        {domains.length > 0 && (
          <Pill onClick={() => onSite(`${domains[0].ssl ? "https" : "http"}://${domains[0].n}`)}><ExternalLink size={13} />{t("Открыть сайт")}</Pill>
        )}
        {card.folder && <Pill onClick={() => onFolder(card.folder!.path)}><FolderOpen size={13} />{t("Папка")}</Pill>}
        <Pill onClick={() => onAsk(card)}><Sparkles size={13} />{t("Спросить ИИ")}</Pill>
        {card.kinds.includes("bot") && <span className="ml-auto inline-flex items-center gap-1 text-xs text-muted"><Bot size={13} />{t("бот")}</span>}
      </footer>
    </article>
  );
}

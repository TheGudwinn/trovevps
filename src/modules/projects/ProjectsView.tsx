import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ChevronDown, RefreshCw, Search } from "lucide-react";
import { errorMessage } from "../../api/app";
import { serversApi } from "../../api/servers";
import { formatSize } from "../../api/sftp";
import { toolsApi, type Inventory } from "../../api/tools";
import { ServerSelect } from "../../components/ServerSelect";
import { Button, Card, Empty, Input, Page } from "../../components/ui";
import { Loading, Orb } from "../../components/Orb";
import { buildCards, domainsOf, healthMap, isOrphan, severity, type Card as ProjectCardModel } from "../../lib/projectsModel";
import { useUi } from "../../store/ui";
import { ProjectCard, type EntityRef } from "./ProjectCard";
import { ActionModal, LogsModal, type ActionKind } from "./ProjectModals";
import { t, tx } from "../../i18n";

type Filter = "all" | "site" | "bot" | "container" | "problems";

const CACHE = "trove.inv2.";
function readCache(id: string): { ts: number; inv: Inventory } | null {
  try {
    const raw = localStorage.getItem(CACHE + id);
    return raw ? (JSON.parse(raw) as { ts: number; inv: Inventory }) : null;
  } catch {
    return null;
  }
}

function ago(ts: number): string {
  const m = Math.round((Date.now() - ts) / 60_000);
  if (m < 1) return t("только что");
  if (m < 60) return t("{0} мин назад", m);
  const h = Math.round(m / 60);
  return h < 24 ? t("{0} ч назад", h) : t("{0} дн. назад", Math.round(h / 24));
}

function Tile({ label, value, tone }: { label: string; value: string | number; tone?: "danger" | "warn" }) {
  return (
    <div className="rounded-[24px] bg-panel px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-0.5 text-2xl font-semibold tracking-[-0.01em] ${tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : ""}`}>{value}</div>
    </div>
  );
}

export function ProjectsView() {
  const setModule = useUi((s) => s.setActive);
  const setGoto = useUi((s) => s.setSftpGoto);
  const setAiAsk = useUi((s) => s.setAiAsk);
  const qc = useQueryClient();
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [pick, setPick] = useState<string | null>(null);
  const serverId = pick ?? servers.data?.[0]?.id ?? null;
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [action, setAction] = useState<{ entity: EntityRef; kind: ActionKind } | null>(null);
  const [logs, setLogs] = useState<EntityRef | null>(null);
  const [note, setNote] = useState("");

  const q = useQuery({
    queryKey: ["inventory", serverId],
    enabled: !!serverId,
    retry: false,
    staleTime: 120_000,
    // Прошлый результат показываем сразу, свежий подтягиваем в фоне.
    initialData: () => (serverId ? readCache(serverId)?.inv : undefined),
    initialDataUpdatedAt: () => (serverId ? readCache(serverId)?.ts : undefined),
    queryFn: async () => {
      const inv = await toolsApi.inventoryScan(serverId!);
      try {
        localStorage.setItem(CACHE + serverId, JSON.stringify({ ts: Date.now(), inv }));
      } catch {
        /* кэш не поместился: не страшно */
      }
      return inv;
    },
  });
  const inv = q.data;
  const domains = useMemo(() => (inv ? domainsOf(inv) : []), [inv]);
  const hq = useQuery({
    queryKey: ["health", serverId, domains.join(",")],
    enabled: !!serverId && domains.length > 0,
    retry: false,
    staleTime: 120_000,
    queryFn: () => toolsApi.siteHealth(serverId!, domains),
  });
  const health = useMemo(() => healthMap(hq.data), [hq.data]);
  const built = useMemo(() => (inv ? buildCards(inv, health) : { cards: [], strayPorts: [] }), [inv, health]);

  if (servers.data?.length === 0) {
    return (
      <Empty icon={<Orb size={64} state="breathing" />} title={t("Проекты")}>
        <p className="text-muted">{t("Сначала добавьте сервер.")}</p>
        <Button variant="primary" onClick={() => setModule("servers")}>{t("Добавить сервер")}</Button>
      </Empty>
    );
  }

  const main = built.cards.filter((c) => !isOrphan(c));
  const orphans = built.cards.filter(isOrphan);
  const count = (k: Filter) => (k === "all" ? main.length : k === "problems" ? main.filter((c) => severity(c) > 0).length : main.filter((c) => c.kinds.includes(k)).length);
  const needle = search.trim().toLowerCase();
  const shown = main.filter((c) => (filter === "all" || (filter === "problems" ? severity(c) > 0 : c.kinds.includes(filter))) && (!needle || c.haystack.includes(needle)));
  const total = inv ? inv.projects.reduce((a, p) => a + p.sizeKb, 0) : 0;
  const bad = main.filter((c) => severity(c) === 2).length;
  const warn = main.filter((c) => severity(c) === 1).length;

  const FILTERS: { id: Filter; label: string }[] = [
    { id: "all", label: t("Все") },
    { id: "site", label: t("Сайты") },
    { id: "bot", label: t("Боты") },
    { id: "container", label: "Docker" },
    { id: "problems", label: t("Замечания") },
  ];

  function ask(c: ProjectCardModel) {
    if (!serverId) return;
    const ctx = [c.folder && t("папка {0}", c.folder.path), c.services.length && t("службы: {0}", c.services.map((s) => s.name).join(", ")), c.containers.length && t("контейнеры: {0}", c.containers.map((x) => x.name).join(", "))].filter(Boolean).join("; ");
    const text = c.problems.length
      ? t("Разберись с проектом «{0}» ({1}). Замечания: {2}. Посмотри логи и состояние, скажи причину и что делать.", c.name, ctx, c.problems.map((p) => p.text).join("; "))
      : t("Расскажи про проект «{0}» ({1}): как он устроен и всё ли с ним в порядке. Посмотри логи и состояние.", c.name, ctx);
    setAiAsk({ serverId, text });
    setModule("ai");
  }

  function askLogs(e: EntityRef) {
    if (!serverId) return;
    setAiAsk({ serverId, text: t("Посмотри логи ({0}) и скажи, нет ли там ошибок и что с ними делать.", e.label) });
    setLogs(null);
    setModule("ai");
  }

  function openSite(url: string) {
    openUrl(url).catch((e) => setNote(errorMessage(e)));
  }

  return (
    <Page
      title={t("Проекты")}
      note={t("Всё, что размещено на сервере, собрано по проектам: сайт, его служба или контейнер, папка и порты. Приложение читает данные сам, а менять что-либо будет только по вашей кнопке.")}
      actions={
        <>
          <ServerSelect servers={servers.data} value={serverId} onChange={setPick} />
          <Button onClick={() => q.refetch()} busy={q.isFetching} title={t("Просканировать сервер заново")}>
            {!q.isFetching && <RefreshCw size={15} />}{t("Обновить")}
          </Button>
        </>
      }
    >
      {q.isPending && serverId && (
        <div className="flex flex-1 flex-col items-center justify-center gap-1">
          <Loading text={t("Сканирую сервер")} state="searching" />
          <p className="-mt-16 max-w-sm text-center text-xs text-muted">{t("Сайты, боты, контейнеры и папки: до минуты. В следующий раз покажу сразу.")}</p>
        </div>
      )}
      {q.isError && !inv && (
        <Card>
          <p className="mb-3 text-sm text-danger">{errorMessage(q.error)}</p>
          <Button onClick={() => q.refetch()}>{t("Повторить")}</Button>
        </Card>
      )}
      {q.isError && inv && <p className="rounded-[22px] bg-danger/10 px-5 py-3 text-sm text-danger" role="alert">{t("Не удалось обновить:")} {errorMessage(q.error)}{t(". Показано сохранённое.")}</p>}
      {note && <p className="rounded-[22px] bg-danger/10 px-5 py-3 text-sm text-danger" role="alert">{note}</p>}

      {inv && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Tile label={t("Сайтов")} value={inv.sites.filter((s) => s.names.some((n) => n && n !== "_")).length} />
            <Tile label={t("Ботов")} value={built.cards.filter((c) => c.kinds.includes("bot")).length} />
            <Tile label={t("Контейнеров")} value={inv.containers.length} />
            <Tile label={t("Служб")} value={inv.services.length} />
            <Tile label={t("Занято проектами")} value={formatSize(total * 1024)} />
            <Tile label={t("Требуют внимания")} value={bad + warn} tone={bad ? "danger" : warn ? "warn" : undefined} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-xs">
              <Search size={15} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("Найти проект, домен, службу")} aria-label={t("Поиск по проектам")} className="!pl-10" />
            </div>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t("Фильтр")}>
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFilter(f.id)}
                  aria-pressed={filter === f.id}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm transition-colors ${filter === f.id ? "bg-fg text-bg" : "bg-panel text-muted hover:text-fg"}`}
                >
                  {f.label}
                  <span className={`text-xs ${filter === f.id ? "opacity-60" : "opacity-70"}`}>{count(f.id)}</span>
                </button>
              ))}
            </div>
            <span className="ml-auto flex items-center gap-2 text-xs text-muted">
              {q.isFetching ? <><Orb size={20} state="working" />{t("обновляю")}</> : q.dataUpdatedAt ? t("обновлено {0}", ago(q.dataUpdatedAt)) : null}
            </span>
          </div>

          {shown.length === 0 ? (
            <Card><p className="text-sm text-muted">{main.length === 0 ? t("Проекты не найдены.") : t("Ничего не подошло под фильтр.")}</p></Card>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,420px),1fr))] gap-4">
              {shown.map((c) => (
                <ProjectCard
                  key={c.id}
                  card={c}
                  health={health}
                  onAction={(entity, kind) => setAction({ entity, kind })}
                  onLogs={setLogs}
                  onSite={openSite}
                  onFolder={(path) => {
                    if (!serverId) return;
                    setGoto({ serverId, path });
                    setModule("sftp");
                  }}
                  onAsk={ask}
                />
              ))}
            </div>
          )}

          {(orphans.length > 0 || built.strayPorts.length > 0) && (
            <details className="group rounded-[28px] bg-panel p-4">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium">
                <ChevronDown size={16} className="-rotate-90 text-muted transition-transform group-open:rotate-0" />
                
                {t("Прочее")}
                <span className="text-xs font-normal text-muted">{t("папки без привязки:")} {orphans.length}  {t("· порты без проекта:")} {built.strayPorts.length}</span>
              </summary>
              {orphans.length > 0 && (
                <div className="mt-3">
                  <p className="mb-1 px-2 text-xs text-muted">{t("Папки, к которым не нашлось ни сайта, ни службы, ни контейнера.")}</p>
                  <ul>
                    {orphans.map((c) => (
                      <li key={c.id} className="flex items-center gap-3 rounded-[18px] px-3 py-2 text-sm hover:bg-raised">
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">{c.folder?.path}</span>
                        <span className="text-xs text-muted">{c.folder?.kinds.map((k) => tx(k)).join(", ")}</span>
                        <span className="w-20 text-right text-xs text-muted">{formatSize((c.sizeKb ?? 0) * 1024)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {built.strayPorts.length > 0 && (
                <div className="mt-3">
                  <p className="mb-1 px-2 text-xs text-muted">{t("Какие программы принимают подключения. 0.0.0.0 и [::] видны из интернета, 127.0.0.1 только самому серверу (если не закрыты файрволом).")}</p>
                  <ul>
                    {built.strayPorts.map((p, i) => (
                      <li key={i} className="flex items-center gap-3 rounded-[18px] px-3 py-2 text-sm hover:bg-raised">
                        <span className="min-w-0 flex-1 truncate">{p.process || t("неизвестно")}</span>
                        <span className="font-mono text-xs text-muted">{p.port}</span>
                        <span className="w-32 text-right text-xs text-muted">{p.port.startsWith("127.") || p.port.startsWith("[::1]") ? t("только локально") : t("доступен снаружи")}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </details>
          )}
        </>
      )}

      {serverId && action && (
        <ActionModal
          serverId={serverId}
          entity={action.entity}
          action={action.kind}
          onClose={() => setAction(null)}
          onDone={() => qc.invalidateQueries({ queryKey: ["inventory", serverId] })}
        />
      )}
      {serverId && logs && <LogsModal serverId={serverId} entity={logs} onClose={() => setLogs(null)} onAsk={() => askLogs(logs)} />}
    </Page>
  );
}

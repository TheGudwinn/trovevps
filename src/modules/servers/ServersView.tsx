import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, PlugZap, ShieldAlert, ShieldCheck, ListChecks, ArrowLeftRight, Search, LayoutGrid, Activity } from "lucide-react";
import { errorMessage } from "../../api/app";
import { Loading, Orb } from "../../components/Orb";
import { serversApi, type HostKeyStatus, type Server, type ServerTest } from "../../api/servers";
import { toolsApi } from "../../api/tools";
import { Button, Chip, Input, Modal, Page } from "../../components/ui";
import { DataModal } from "./DataModal";
import { SecurityModal } from "./SecurityModal";
import { ServerForm } from "./ServerForm";
import { SshImport } from "./SshImport";
import { LiveStats } from "./LiveStats";
import { useServersView } from "../../store/serversView";
import { t } from "../../i18n";

const TOOL_LABELS: Record<string, string> = {
  zstd: "zstd",
  gzip: "gzip",
  tar: "tar",
  git: "git",
  restic: "restic",
  pg_dump: "pg_dump",
  mysqldump: "mysqldump",
  tmux: "tmux",
  systemctl: "systemd",
  rsync: "rsync",
};

export function ServersView() {
  const qc = useQueryClient();
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [editing, setEditing] = useState<Server | "new" | null>(null);
  const [removing, setRemoving] = useState<Server | null>(null);
  const [hostKey, setHostKey] = useState<{ server: Server; status: HostKeyStatus } | null>(null);
  const [results, setResults] = useState<Record<string, ServerTest | { error: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [securing, setSecuring] = useState<Server | null>(null);
  const [filter, setFilter] = useState("");
  const view = useServersView((v) => v.mode);
  const setView = useServersView((v) => v.setMode);
  const badges = useQuery({ queryKey: ["backup-badges"], queryFn: toolsApi.backupBadges });

  const remove = useMutation({
    mutationFn: (id: string) => serversApi.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["servers"] });
      setRemoving(null);
    },
  });

  async function runTest(server: Server) {
    setBusy(server.id);
    try {
      const test = await serversApi.test(server.id);
      setResults((r) => ({ ...r, [server.id]: test }));
      qc.invalidateQueries({ queryKey: ["servers"] });
    } catch (e) {
      setResults((r) => ({ ...r, [server.id]: { error: errorMessage(e) } }));
    } finally {
      setBusy(null);
    }
  }

  async function check(server: Server) {
    setBusy(server.id);
    try {
      const status = await serversApi.probeHostKey(server.id);
      if (status.status === "trusted") {
        await runTest(server);
      } else {
        setBusy(null);
        setHostKey({ server, status });
      }
    } catch (e) {
      setResults((r) => ({ ...r, [server.id]: { error: errorMessage(e) } }));
      setBusy(null);
    }
  }

  async function confirmHostKey() {
    if (!hostKey) return;
    const { server, status } = hostKey;
    setHostKey(null);
    try {
      await serversApi.trustHostKey(server.id, { keyType: status.keyType, fingerprint: status.fingerprint });
      await qc.invalidateQueries({ queryKey: ["servers"] });
      await runTest(server);
    } catch (e) {
      setResults((r) => ({ ...r, [server.id]: { error: errorMessage(e) } }));
    }
  }

  const all = servers.data ?? [];
  const nameOf = (id: string | null) => all.find((s) => s.id === id)?.name;
  const q = filter.trim().toLowerCase();
  const list = q ? all.filter((s) => `${s.name} ${s.host} ${s.tags.join(" ")}`.toLowerCase().includes(q)) : all;

  return (
    <Page
      title={t("Серверы")}
      note={t("Сначала нажмите «Проверить»: приложение покажет отпечаток сервера, подтвердите его, и можно открывать терминал и файлы. Пароли и ключи хранятся в хранилище Windows.")}
      actions={
        <>
          <div role="group" aria-label={t("Вид серверов")} className="flex rounded-full bg-panel p-1">
            {([["tile", LayoutGrid, t("Плитки")], ["live", Activity, t("Живые карточки")]] as const).map(([m, Icon, label]) => (
              <button key={m} type="button" aria-pressed={view === m} title={label} aria-label={label} onClick={() => setView(m)} className="rounded-full p-2 text-muted transition-colors duration-200 hover:text-fg aria-pressed:bg-fg aria-pressed:text-bg">
                <Icon size={15} />
              </button>
            ))}
          </div>
          <Button onClick={() => setDataOpen(true)}>
            <ArrowLeftRight size={15} />  {t("Данные")}
          </Button>
          <Button onClick={() => setImporting(true)}>{t("Импорт из ssh config")}</Button>
          <Button variant="primary" onClick={() => setEditing("new")}>
            <Plus size={16} />  {t("Добавить сервер")}
          </Button>
        </>
      }
    >
      {importing && <SshImport onClose={() => setImporting(false)} />}
      {dataOpen && <DataModal onClose={() => setDataOpen(false)} />}
      {securing && <SecurityModal server={securing} onClose={() => setSecuring(null)} />}

      <>
        {servers.isPending && (
          <Loading text={t("Загружаю серверы")} />
        )}
        {servers.isError && <p className="rounded-lg bg-danger/10 px-3 py-2 text-danger">{errorMessage(servers.error)}</p>}

        {servers.isSuccess && all.length === 0 && (
          <div className="mx-auto mt-24 max-w-sm text-center">
            <div className="mx-auto mb-5 flex justify-center"><Orb size={64} state="breathing" /></div>
            <h2 className="mb-2 text-lg font-medium">{t("Серверов пока нет")}</h2>
            <p className="mb-6 text-muted">{t("Добавьте первый сервер: адрес и ключ или пароль. Всё хранится только на этом компьютере.")}</p>
            <Button variant="primary" onClick={() => setEditing("new")}>
              <Plus size={16} />  {t("Добавить сервер")}
            </Button>
          </div>
        )}

        {all.length > 4 && (
          <div className="relative max-w-sm">
            <Search size={15} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("Найти сервер или тег")} aria-label={t("Поиск серверов")} className="!rounded-full !pl-10" />
          </div>
        )}
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,380px),1fr))] gap-5">
          {list.map((s, i) => {
            const result = results[s.id];
            return (
              <li key={s.id} style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }} className="rise @container rounded-[34px] bg-panel p-6 transition-colors duration-200 hover:bg-raised/60">
                <div className="flex flex-col gap-5">
                  <div className="flex items-center gap-4">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color ?? "var(--color-dim)" }} />
                        <span className="truncate text-lg font-medium leading-tight">{s.name}</span>
                        {s.tags.slice(0, 2).map((tg) => (
                          <Chip key={tg} tone={tg.trim().toLowerCase() === "prod" ? "danger" : "neutral"}>{tg}</Chip>
                        ))}
                      </div>
                      <span className="truncate font-mono text-xs text-muted">
                        {s.username}@{s.host}:{s.port}
                        {s.jumpServerId && nameOf(s.jumpServerId) ? t(" · через {0}", nameOf(s.jumpServerId) ?? "") : ""}
                      </span>
                    </div>
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center" title={busy === s.id ? t("Подключаюсь…") : result && "system" in result ? t("Сервер отвечает") : result && "error" in result ? t("Сервер не отвечает") : t("Состояние пока не проверялось")}>
                      {busy === s.id ? <Orb size={22} state="connecting" /> : result && "system" in result ? <Orb size={22} state="breathing" /> : <span className={result && "error" in result ? "status-dot status-dot-bad" : "status-dot"} />}
                    </span>
                  </div>

                  {view === "live" && <LiveStats server={s} />}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
                    <span className={`inline-flex items-center gap-1.5 ${s.hostKey ? "text-ok" : ""}`} title={s.hostKey ? t("Отпечаток ключа сервера сохранён") : t("Отпечаток появится при первом подключении")}>
                      {s.hostKey ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
                      {s.hostKey ? t("ключ подтверждён") : t("ключ не подтверждён")}
                    </span>
                    {!s.hasSecret && <Chip tone="warn" title={t("Откройте «Изменить» и введите пароль или ключ")}>{t("нужен пароль или ключ")}</Chip>}
                    {(() => {
                      const b = badges.data?.find((x) => x.serverId === s.id);
                      if (!b) return <span title={t("Для этого сервера нет заданий резервного копирования")}>{t("бэкап не настроен")}</span>;
                      return b.installed > 0 ? <span className="text-ok">{t("бэкап: {0} акт.", b.installed)}</span> : <span className="text-warn" title={t("Задание создано, но не установлено на сервер")}>{t("бэкап не установлен")}</span>;
                    })()}
                  </div>

                  <div className="flex items-center gap-2">
                    <Button variant="primary" onClick={() => check(s)} busy={busy === s.id} className="shrink-0">
                      {busy !== s.id && <PlugZap size={15} />} {busy === s.id ? t("Проверяю…") : t("Проверить")}
                    </Button>
                    <Button onClick={() => setSecuring(s)} disabled={!s.hostKey} aria-label={t("Безопасность")} title={s.hostKey ? t("Проверить настройки безопасности") : t("Сначала нажмите «Проверить» и подтвердите ключ")} className="shrink-0">
                      <ListChecks size={15} />
                      <span className="hidden @[380px]:inline">{t("Безопасность")}</span>
                    </Button>
                    <span className="flex-1" />
                    <Button onClick={() => setEditing(s)} aria-label={t("Изменить {0}", s.name)} title={t("Изменить {0}", s.name)} className="shrink-0 !px-3">
                      <Pencil size={15} />
                    </Button>
                    <Button variant="danger" onClick={() => setRemoving(s)} aria-label={t("Удалить {0}", s.name)} title={t("Удалить {0}", s.name)} className="shrink-0 !px-3">
                      <Trash2 size={15} />
                    </Button>
                  </div>
                </div>

                {result && "error" in result && (
                  <p className="mt-3 rounded-2xl bg-danger/10 px-4 py-2.5 text-sm text-danger">{result.error}</p>
                )}
                {result && "system" in result && (
                  <div className="mt-3 rounded-2xl bg-bg px-4 py-3 text-sm">
                    <div className="mb-2 text-muted">
                      {result.system}  {t("· подключение")} {result.latencyMs}  {t("мс")}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {result.tools.map((tool) => (
                        <span
                          key={tool.name}
                          title={tool.available ? t("установлено") : t("не найдено на сервере")}
                          className={`rounded-md px-2 py-0.5 text-xs ${tool.available ? "bg-ok/15 text-ok" : "bg-raised text-muted line-through"}`}
                        >
                          {TOOL_LABELS[tool.name] ?? tool.name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </>

      {editing && <ServerForm server={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}

      {removing && (
        <Modal
          title={t("Удалить сервер?")}
          width="max-w-md"
          onClose={() => setRemoving(null)}
          footer={
            <>
              <Button onClick={() => setRemoving(null)}>{t("Отмена")}</Button>
              <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(removing.id)}>
                
                {t("Удалить")}
              </Button>
            </>
          }
        >
          <p className="text-muted">
            {t("«{0}» будет удалён из приложения вместе с сохранённым паролем или ключом. Сам сервер не изменится.", removing.name)}
          </p>
          {remove.isError && <p className="mt-3 text-danger">{errorMessage(remove.error)}</p>}
        </Modal>
      )}

      {hostKey && (
        <Modal
          title={hostKey.status.status === "changed" ? t("Ключ сервера изменился") : t("Подтвердите ключ сервера")}
          width="max-w-xl"
          onClose={() => setHostKey(null)}
          footer={
            <>
              <Button onClick={() => setHostKey(null)}>{t("Отмена")}</Button>
              <Button variant={hostKey.status.status === "changed" ? "danger" : "primary"} onClick={confirmHostKey}>
                {hostKey.status.status === "changed" ? t("Всё равно доверять") : t("Доверять и продолжить")}
              </Button>
            </>
          }
        >
          {hostKey.status.status === "changed" ? (
            <p className="mb-4 rounded-2xl bg-danger/10 px-4 py-2.5 text-sm text-danger">
              
              {t("Ключ сервера {0} отличается от сохранённого. Это бывает после переустановки сервера, но может означать подмену. Если вы не меняли сервер, не продолжайте.", hostKey.server.host)}
            </p>
          ) : (
            <p className="mb-4 text-muted">
              
              {t("К серверу {0} подключаются впервые. Сверьте отпечаток с тем, что показывает ваш хостинг или команда", hostKey.server.host)} <span className="font-mono">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</span> {t("на сервере. Логин и пароль пока не отправлялись.")}
            </p>
          )}
          <dl className="flex flex-col gap-3 text-sm">
            {hostKey.status.pinned && (
              <div>
                <dt className="text-xs text-muted">{t("Был сохранён")}</dt>
                <dd className="break-all font-mono">{hostKey.status.pinned.fingerprint}</dd>
              </div>
            )}
            <div>
              <dt className="text-xs text-muted">{t("Сервер предъявил ({0})", hostKey.status.keyType)}</dt>
              <dd className="break-all font-mono">{hostKey.status.fingerprint}</dd>
            </div>
          </dl>
        </Modal>
      )}
    </Page>
  );
}

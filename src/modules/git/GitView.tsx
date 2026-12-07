import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { GitBranch, Plus, Search, X } from "lucide-react";
import { errorMessage } from "../../api/app";
import { gitApi, type Repo } from "../../api/git";
import { localFs } from "../../api/sftp";
import { serversApi } from "../../api/servers";
import { ServerSelect } from "../../components/ServerSelect";
import { Button, Card, Chip, Input, Page } from "../../components/ui";
import { useUi } from "../../store/ui";
import { TaskPanel, useTasks } from "../sftp/TaskPanel";
import { locale, t } from "../../i18n";

export function GitView() {
  const setModule = useUi((s) => s.setActive);
  const tasks = useTasks();
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [pick, setPick] = useState<string | null>(null);
  const serverId = pick ?? servers.data?.[0]?.id ?? null;
  const [roots, setRoots] = useState<string[]>([]);
  const [newRoot, setNewRoot] = useState("");
  const [dir, setDir] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [started, setStarted] = useState("");

  useEffect(() => {
    gitApi.defaultRoots().then((r) => setRoots(r)).catch(() => {});
    localFs.home().then((h) => setDir(`${h}\\vps-desk-bundles`)).catch(() => {});
  }, []);

  const scan = useMutation({
    mutationFn: () => gitApi.scan(serverId!, roots),
    onSuccess: (repos) => setSelected(repos.filter((r) => r.dirty >= 0).map((r) => r.path)),
  });
  const bundle = useMutation({
    mutationFn: () => gitApi.bundle(serverId!, selected, dir),
    onSuccess: () => setStarted(t("Выгрузка запущена, файлы появятся в {0}", dir)),
  });
  const addRoot = () => {
    const v = newRoot.trim();
    if (v && !roots.includes(v)) setRoots((x) => [...x, v]);
    setNewRoot("");
  };
  const repos: Repo[] = scan.data ?? [];
  const toggle = (p: string) => setSelected((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));
  const dirtyCount = repos.filter((r) => selected.includes(r.path) && r.dirty > 0).length;

  if (servers.data?.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-10">
        <div className="max-w-sm text-center">
          <GitBranch size={30} strokeWidth={1.5} className="mx-auto mb-5 text-muted" />
          <h1 className="mb-2 text-lg font-medium">Git</h1>
          <p className="mb-6 text-muted">{t("Сначала добавьте сервер.")}</p>
          <Button variant="primary" onClick={() => setModule("servers")}>{t("Добавить сервер")}</Button>
        </div>
      </div>
    );
  }

  return (
    <Page
      title={t("Git-проекты")}
      actions={<ServerSelect servers={servers.data} value={serverId} onChange={(id) => { setPick(id); scan.reset(); setSelected([]); }} />}
      note={<>{t("Находит репозитории на сервере и выгружает каждый одним файлом")} <span className="font-mono text-fg">.bundle</span>  {t("со всеми ветками и тегами. Восстановление:")} <span className="font-mono text-fg">{t("git clone файл.bundle")}</span>{t(". Незакоммиченные правки в файл не попадают.")}</>}
    >
      <Card className="flex flex-col gap-4">
        <div className="text-xs font-medium text-muted">{t("Где искать на сервере")}</div>
        <div className="flex flex-wrap items-center gap-2">
          {roots.map((r) => (
            <span key={r} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-raised pl-4 pr-1.5 font-mono text-xs">
              {r}
              <button type="button" aria-label={t("Убрать {0}", r)} onClick={() => setRoots((x) => x.filter((y) => y !== r))} className="grid h-6 w-6 place-items-center rounded-full text-muted transition-colors hover:bg-fg hover:text-bg">
                <X size={13} />
              </button>
            </span>
          ))}
          {roots.length === 0 && <span className="text-sm text-muted">{t("Добавьте хотя бы одну папку")}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <form
            className="flex min-w-64 flex-1 items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addRoot();
            }}
          >
            <Input value={newRoot} onChange={(e) => setNewRoot(e.target.value)} placeholder={t("/путь/к/папке")} aria-label={t("Новая папка")} className="h-11 flex-1 !rounded-full px-5 font-mono" />
            <Button type="submit" disabled={!newRoot.trim()}>
              <Plus size={15} />  {t("Добавить")}
            </Button>
          </form>
          <Button variant="primary" disabled={!serverId || roots.length === 0} busy={scan.isPending} onClick={() => scan.mutate()}>
            {!scan.isPending && <Search size={15} />} {scan.isPending ? t("Ищу…") : t("Найти репозитории")}
          </Button>
        </div>
      </Card>
      {scan.isError && <p className="text-sm text-danger">{errorMessage(scan.error)}</p>}
      {scan.isSuccess && repos.length === 0 && <p className="text-sm text-muted">{t("Репозиториев не нашлось. Поиск идёт на глубину 5 папок.")}</p>}

      {repos.length > 0 && (
        <>
          <Card className="overflow-hidden !p-0">
            <div className={`${ROW} text-xs text-muted`}>
              <input type="checkbox" aria-label={t("Выбрать все")} checked={selected.length === repos.length} onChange={(e) => setSelected(e.target.checked ? repos.map((r) => r.path) : [])} />
              <span>{t("Найдено")} {repos.length}{t(", выбрано")} {selected.length}</span>
              <span>{t("Ветка")}</span>
              <span>{t("Состояние")}</span>
              <span className="text-right">{t("Коммит")}</span>
            </div>
            <ul>
              {repos.map((r) => (
                <li key={r.path}>
                  <label className={`${ROW} cursor-pointer text-sm transition-colors duration-150 hover:bg-raised`}>
                    <input type="checkbox" checked={selected.includes(r.path)} onChange={() => toggle(r.path)} />
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-xs">{r.path}</span>
                      <span className="block truncate text-xs text-muted">{r.remote || t("без remote")}</span>
                    </span>
                    <span className="truncate text-xs text-muted">{r.branch || "—"}</span>
                    <span>{r.dirty > 0 ? <Chip tone="warn">{r.dirty}  {t("не в коммитах")}</Chip> : <Chip tone="ok">{t("чисто")}</Chip>}</span>
                    <span className="text-right text-xs text-muted">{r.lastCommit ? new Date(r.lastCommit).toLocaleDateString(locale()) : t("нет")}</span>
                  </label>
                </li>
              ))}
            </ul>
          </Card>
          {dirtyCount > 0 && <p className="text-sm text-warn">{t("В")} {dirtyCount}  {t("из выбранных есть правки без коммита: в bundle попадут только коммиты.")}</p>}
          <Card className="sticky bottom-0 flex flex-wrap items-end gap-3 bg-raised">
            <div className="min-w-64 flex-1">
              <label htmlFor="dir" className="mb-1.5 block text-xs font-medium text-muted">{t("Локальная папка для файлов")}</label>
              <Input id="dir" value={dir} onChange={(e) => setDir(e.target.value)} className="h-11 !rounded-full px-5 font-mono" />
            </div>
            <Button variant="primary" className="h-11" disabled={selected.length === 0 || !dir.trim() || bundle.isPending} onClick={() => bundle.mutate()}>
              
              {t("Выгрузить выбранные ({0})", selected.length)}
            </Button>
          </Card>
          {bundle.isError && <p className="text-sm text-danger">{errorMessage(bundle.error)}</p>}
          {started && !bundle.isError && <p className="text-sm text-ok">{started}</p>}
        </>
      )}
      <TaskPanel tasks={tasks} />
    </Page>
  );
}

const ROW = "grid grid-cols-[20px_minmax(0,1fr)_110px_150px_90px] items-center gap-4 border-b border-line/60 px-5 py-3 last:border-b-0";

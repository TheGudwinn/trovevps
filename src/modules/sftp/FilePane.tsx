import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, File, Folder, FolderPlus, Link2, Pencil, RefreshCw, ShieldCheck, Star, Trash2 } from "lucide-react";
import clsx from "clsx";
import { errorMessage } from "../../api/app";
import { bookmarksApi, formatDate, formatMode, formatSize, localFs, sftpApi, type FsEntry } from "../../api/sftp";
import { Button, Input, Modal } from "../../components/ui";
import { Loading } from "../../components/Orb";
import { t } from "../../i18n";

export type PaneKind = "local" | "remote";

interface Props {
  kind: PaneKind;
  title: string;
  serverId?: string;
  path: string | null;
  onPath: (p: string) => void;
  selection: string[];
  onSelection: (paths: string[]) => void;
  onOpenFile?: (entry: FsEntry) => void;
  dropActive?: boolean;
}

const isWinRoot = (p: string) => /^[A-Za-z]:[\\/]?$/.test(p);

export function parentOf(kind: PaneKind, p: string): string {
  if (kind === "remote") {
    const t = p.replace(/\/+$/, "");
    const i = t.lastIndexOf("/");
    return i <= 0 ? "/" : t.slice(0, i);
  }
  if (p === "" ) return "";
  if (isWinRoot(p)) return "";
  const t = p.replace(/[\\/]+$/, "");
  const i = Math.max(t.lastIndexOf("\\"), t.lastIndexOf("/"));
  if (i < 0) return "";
  const head = t.slice(0, i);
  return isWinRoot(head + "\\") && !head.includes("\\") ? head + "\\" : head || "/";
}

type Dialog =
  | { type: "mkdir" }
  | { type: "rename"; entry: FsEntry }
  | { type: "chmod"; entry: FsEntry }
  | { type: "remove"; entries: FsEntry[] };

export function FilePane({ kind, title, serverId, path, onPath, selection, onSelection, onOpenFile, dropActive }: Props) {
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [pathInput, setPathInput] = useState("");
  const lastClicked = useRef<string | null>(null);

  const listing = useQuery({
    queryKey: ["fs", kind, serverId ?? "", path],
    enabled: kind === "local" ? path !== null : !!serverId,
    retry: false,
    queryFn: async () => {
      if (kind === "local") {
        if (path === "") {
          const roots = await localFs.roots();
          return { path: "", entries: roots.map((r) => ({ name: r, path: r, kind: "dir", targetIsDir: false, size: 0, mtime: null, mode: null, owner: null }) as FsEntry) };
        }
        return localFs.list(path!);
      }
      return sftpApi.list(serverId!, path);
    },
  });

  const cwd = listing.data?.path ?? path ?? "";
  useEffect(() => {
    setPathInput(cwd);
  }, [cwd]);
  // Первая загрузка удалённой панели: сервер сам называет домашнюю папку.
  useEffect(() => {
    if (listing.data && listing.data.path !== path && kind === "remote") onPath(listing.data.path);
  }, [listing.data, path, kind, onPath]);

  const entries = listing.data?.entries ?? [];
  const byPath = useMemo(() => new Map(entries.map((e) => [e.path, e])), [entries]);
  const selected = selection.map((p) => byPath.get(p)).filter((e): e is FsEntry => !!e);

  const refresh = () => qc.invalidateQueries({ queryKey: ["fs", kind, serverId ?? ""] });
  const bookmarks = useQuery({
    queryKey: ["bookmarks", serverId],
    enabled: kind === "remote" && !!serverId,
    queryFn: () => bookmarksApi.list(serverId!),
  });

  function go(p: string) {
    onSelection([]);
    lastClicked.current = null;
    onPath(p);
  }

  function open(e: FsEntry) {
    if (e.kind === "dir" || e.targetIsDir) go(e.path);
    else if (kind === "remote" && e.kind !== "other") onOpenFile?.(e);
  }

  function click(e: FsEntry, ev: React.MouseEvent) {
    if (ev.shiftKey && lastClicked.current) {
      const a = entries.findIndex((x) => x.path === lastClicked.current);
      const b = entries.findIndex((x) => x.path === e.path);
      const [from, to] = a < b ? [a, b] : [b, a];
      onSelection(entries.slice(from, to + 1).map((x) => x.path));
    } else if (ev.ctrlKey || ev.metaKey) {
      onSelection(selection.includes(e.path) ? selection.filter((p) => p !== e.path) : [...selection, e.path]);
      lastClicked.current = e.path;
    } else {
      onSelection([e.path]);
      lastClicked.current = e.path;
    }
  }

  const canAct = !listing.isError && cwd !== "" || (kind === "remote" && cwd !== "");
  const bookmarkHere = bookmarks.data?.find((b) => b.path === cwd);
  const toggleBookmark = useMutation({
    mutationFn: async () => {
      if (bookmarkHere) await bookmarksApi.remove(bookmarkHere.id);
      else await bookmarksApi.add(serverId!, cwd, "");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["bookmarks", serverId] }),
  });

  return (
    <section className={clsx("@container flex min-w-0 flex-1 flex-col rounded-[30px] bg-panel overflow-hidden transition-shadow", dropActive ? "shadow-[inset_0_0_0_2px_rgb(255_255_255/0.6)]" : "")}>
      <header className="flex items-center gap-1 px-3 py-3">
        <span className="px-2 text-xs font-medium text-muted">{title}</span>
        <IconBtn label={t("Вверх")} onClick={() => go(parentOf(kind, cwd))} disabled={kind === "local" ? cwd === "" : cwd === "/"}>
          <ArrowUp size={15} />
        </IconBtn>
        <form
          className="min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            go(pathInput.trim());
          }}
        >
          <Input value={pathInput} placeholder={t("Диски")} onChange={(e) => setPathInput(e.target.value)} aria-label={t("Путь: {0}", title)} className="!rounded-full py-1.5 font-mono text-xs" />
        </form>
        <IconBtn label={t("Обновить")} onClick={refresh}>
          <RefreshCw size={14} className={listing.isFetching ? "animate-spin" : ""} />
        </IconBtn>
        {kind === "remote" && (
          <IconBtn label={bookmarkHere ? t("Убрать из закладок") : t("В закладки")} onClick={() => toggleBookmark.mutate()} disabled={!canAct}>
            <Star size={15} className={bookmarkHere ? "fill-accent text-accent" : ""} />
          </IconBtn>
        )}
        {kind === "remote" && (
          <>
        <span className="mx-1 h-4 w-px bg-line" />
          <IconBtn label={t("Новая папка")} onClick={() => setDialog({ type: "mkdir" })} disabled={!canAct}>
            <FolderPlus size={15} />
          </IconBtn>
          <IconBtn label={t("Переименовать")} onClick={() => selected[0] && setDialog({ type: "rename", entry: selected[0] })} disabled={selected.length !== 1}>
            <Pencil size={14} />
          </IconBtn>
          <IconBtn label={t("Права доступа")} onClick={() => selected[0] && setDialog({ type: "chmod", entry: selected[0] })} disabled={selected.length !== 1}>
            <ShieldCheck size={15} />
          </IconBtn>
          <IconBtn label={t("Удалить")} onClick={() => setDialog({ type: "remove", entries: selected })} disabled={selected.length === 0}>
            <Trash2 size={15} />
          </IconBtn>
          </>
        )}
      </header>

      {kind === "remote" && (bookmarks.data?.length ?? 0) > 0 && (
        <div className="flex gap-1 overflow-x-auto border-b border-line px-2 py-1.5">
          {bookmarks.data!.map((b) => (
            <button key={b.id} onClick={() => go(b.path)} title={b.path} className="shrink-0 rounded-md bg-raised px-2 py-0.5 text-xs text-muted hover:text-fg">
              {b.title}
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-[1fr_4.5rem] @[480px]:grid-cols-[1fr_5rem_8rem] @[620px]:grid-cols-[1fr_5.5rem_8.5rem_3.5rem] gap-2 px-4 py-1.5 text-[11px] uppercase tracking-wide text-muted">
        <span>{t("Имя")}</span>
        <span className="text-right">{t("Размер")}</span>
        <span className="hidden @[480px]:block">{t("Изменён")}</span>
        <span className="hidden @[620px]:block">{kind === "remote" ? t("Права") : ""}</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto" onClick={(e) => e.target === e.currentTarget && onSelection([])}>
        {listing.isPending && <Loading compact text={t("Загружаю")} />}
        {listing.isError && (
          <div className="px-4 py-3 text-sm">
            <p className="mb-3 text-danger">{errorMessage(listing.error)}</p>
            <Button onClick={() => listing.refetch()}>{t("Повторить")}</Button>
          </div>
        )}
        {listing.data && entries.length === 0 && <p className="px-4 py-3 text-sm text-muted">{t("Папка пуста.")}</p>}
        {entries.map((e) => {
          const isDir = e.kind === "dir" || e.targetIsDir;
          return (
            <div
              key={e.path}
              role="row"
              aria-selected={selection.includes(e.path)}
              onClick={(ev) => click(e, ev)}
              onDoubleClick={() => open(e)}
              className="mx-2 grid cursor-default grid-cols-[1fr_4.5rem] @[480px]:grid-cols-[1fr_5rem_8rem] @[620px]:grid-cols-[1fr_5.5rem_8.5rem_3.5rem] items-center gap-2 rounded-2xl px-3 py-2 text-sm transition-colors hover:bg-raised aria-selected:bg-accent/15"
            >
              <span className="flex min-w-0 items-center gap-2">
                {isDir ? <Folder size={15} className="shrink-0 text-accent" /> : e.kind === "link" ? <Link2 size={15} className="shrink-0 text-muted" /> : <File size={15} className="shrink-0 text-muted" />}
                <span className="truncate">{e.name}</span>
              </span>
              <span className="text-right text-xs text-muted">{isDir ? "" : formatSize(e.size)}</span>
              <span className="hidden text-xs text-muted @[480px]:block">{formatDate(e.mtime)}</span>
              <span className="hidden font-mono text-xs text-muted @[620px]:block">{formatMode(e.mode)}</span>
            </div>
          );
        })}
      </div>

      {dialog && serverId && (
        <PaneDialog
          dialog={dialog}
          serverId={serverId}
          cwd={cwd}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            onSelection([]);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function IconBtn({ label, children, ...props }: { label: string; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...props} aria-label={label} title={label} className="rounded-full p-2 text-muted hover:bg-raised hover:text-fg disabled:pointer-events-none disabled:opacity-35">
      {children}
    </button>
  );
}

function PaneDialog({ dialog, serverId, cwd, onClose, onDone }: { dialog: Dialog; serverId: string; cwd: string; onClose: () => void; onDone: () => void }) {
  const initial = dialog.type === "rename" ? dialog.entry.name : dialog.type === "chmod" ? formatMode(dialog.entry.mode) : "";
  const [value, setValue] = useState(initial);
  const run = useMutation({
    mutationFn: async () => {
      switch (dialog.type) {
        case "mkdir":
          return sftpApi.mkdir(serverId, cwd, value.trim());
        case "rename":
          return sftpApi.rename(serverId, dialog.entry.path, value.trim());
        case "chmod": {
          if (!/^[0-7]{3,4}$/.test(value.trim())) throw { code: "invalid", message: t("Права записываются как 644 или 0755.") };
          return sftpApi.chmod(serverId, dialog.entry.path, parseInt(value.trim(), 8));
        }
        case "remove":
          for (const e of dialog.entries) await sftpApi.remove(serverId, e.path);
      }
    },
    onSuccess: onDone,
  });

  const titles = { mkdir: t("Новая папка"), rename: t("Переименовать"), chmod: t("Права доступа"), remove: t("Удалить") };
  return (
    <Modal
      title={titles[dialog.type]}
      width="max-w-md"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("Отмена")}</Button>
          <Button variant={dialog.type === "remove" ? "danger" : "primary"} disabled={run.isPending} onClick={() => run.mutate()}>
            {dialog.type === "remove" ? t("Удалить") : t("Готово")}
          </Button>
        </>
      }
    >
      {dialog.type === "remove" ? (
        <div className="text-sm">
          <p className="mb-2">
            {dialog.entries.length === 1 ? t("Удалить «{0}»?", dialog.entries[0].name) : t("Удалить {0} элементов?", dialog.entries.length)}  {t("Папки удаляются вместе со всем содержимым. Вернуть их не получится.")}
          </p>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run.mutate();
          }}
        >
          <Input autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder={dialog.type === "chmod" ? "644" : t("Имя")} className={dialog.type === "chmod" ? "font-mono" : ""} />
          {dialog.type === "chmod" && <p className="mt-2 text-xs text-muted">{t("Восьмеричная запись: 644 — файл, 755 — папка или скрипт.")}</p>}
        </form>
      )}
      {run.isError && <p className="mt-3 text-sm text-danger">{errorMessage(run.error)}</p>}
    </Modal>
  );
}

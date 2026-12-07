import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { ArchiveRestore, ArchiveX, ArrowLeft, ArrowRight, FolderTree } from "lucide-react";
import { errorMessage } from "../../api/app";
import { localFs, sftpApi } from "../../api/sftp";
import { serversApi } from "../../api/servers";
import { Button } from "../../components/ui";
import { ServerSelect } from "../../components/ServerSelect";
import { useUi } from "../../store/ui";
import { Editor } from "./Editor";
import { FilePane } from "./FilePane";
import { TaskPanel, useTasks } from "./TaskPanel";
import { t } from "../../i18n";

export function SftpView({ visible }: { visible: boolean }) {
  const setModule = useUi((s) => s.setActive);
  const goto = useUi((s) => s.sftpGoto);
  const setGoto = useUi((s) => s.setSftpGoto);
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const tasks = useTasks();
  const [serverId, setServerId] = useState<string | null>(null);
  const [remotePath, setRemotePath] = useState<string | null>(null);
  const [localPath, setLocalPath] = useState<string | null>(null);
  const [remoteSel, setRemoteSel] = useState<string[]>([]);
  const [localSel, setLocalSel] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [dropping, setDropping] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // Подключаться к серверу начинаем только когда раздел впервые открыт.
  const [seen, setSeen] = useState(visible);
  useEffect(() => {
    if (visible) setSeen(true);
  }, [visible]);

  // Переход из раздела «Проекты»: открыть нужную папку на нужном сервере.
  useEffect(() => {
    if (!goto) return;
    setServerId(goto.serverId);
    setRemotePath(goto.path);
    setRemoteSel([]);
    setGoto(null);
  }, [goto, setGoto]);
  useEffect(() => {
    localFs.home().then(setLocalPath).catch(() => setLocalPath(""));
  }, []);
  useEffect(() => {
    if (!serverId && servers.data?.length) setServerId(servers.data[0].id);
  }, [servers.data, serverId]);

  // Файлы, брошенные из проводника на окно, уходят в текущую удалённую папку.
  useEffect(() => {
    if (!visible || !serverId) return;
    const un = getCurrentWebview().onDragDropEvent((ev) => {
      const p = ev.payload;
      if (p.type === "enter" || p.type === "over") setDropping(true);
      else if (p.type === "leave") setDropping(false);
      else if (p.type === "drop") {
        setDropping(false);
        if (remotePath && p.paths.length) {
          sftpApi.upload(serverId, p.paths, remotePath).catch((e) => setError(errorMessage(e)));
        }
      }
    });
    return () => {
      un.then((f) => f());
    };
  }, [visible, serverId, remotePath]);

  function switchServer(id: string) {
    setServerId(id);
    setRemotePath(null);
    setRemoteSel([]);
    setError("");
  }

  function upload() {
    if (!serverId || !remotePath || localSel.length === 0) return;
    setError("");
    sftpApi.upload(serverId, localSel, remotePath).catch((e) => setError(errorMessage(e)));
  }
  function download() {
    if (!serverId || !localPath || remoteSel.length === 0) return;
    setError("");
    sftpApi.download(serverId, remoteSel, localPath).catch((e) => setError(errorMessage(e)));
  }

  if (!seen) return null;

  function downloadArchive() {
    if (!serverId || !localPath || remoteSel.length !== 1) return;
    setError("");
    sftpApi.downloadArchive(serverId, remoteSel[0], localPath).catch((e) => setError(errorMessage(e)));
  }
  function uploadArchive() {
    if (!serverId || !remotePath || localSel.length !== 1) return;
    if (!window.confirm(t("Распаковать архив в {0}? Файлы с совпадающими именами будут заменены.", remotePath))) return;
    setError("");
    sftpApi.uploadArchive(serverId, localSel[0], remotePath).catch((e) => setError(errorMessage(e)));
  }

  return (
    <div className="flex h-full flex-col gap-4 p-6" hidden={!visible}>
      {servers.data?.length === 0 ? (
        <div className="flex h-full items-center justify-center">
          <div className="max-w-sm text-center">
            <FolderTree size={30} strokeWidth={1.5} className="mx-auto mb-5 text-muted" />
            <h2 className="mb-2 text-lg font-medium">{t("Файлы")}</h2>
            <p className="mb-6 text-muted">{t("Добавьте сервер, чтобы видеть его файлы рядом с локальными.")}</p>
            <Button variant="primary" onClick={() => setModule("servers")}>
              
              {t("Добавить сервер")}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="@container flex items-center gap-3">
            <ServerSelect servers={servers.data} value={serverId} onChange={switchServer} />
            <div className="ml-auto flex items-center gap-2 [&>button]:shrink-0 [&>button]:whitespace-nowrap">
              <Button onClick={uploadArchive} aria-label={t("Распаковать на сервере")} disabled={localSel.length !== 1 || !remotePath} title={t("Выберите слева архив .tar, .tar.gz или .tar.zst: он распакуется в текущую папку сервера")}>
                <ArchiveRestore size={15} /><span className="hidden @[1000px]:inline">{t("Распаковать на сервере")}</span>
              </Button>
              <Button onClick={downloadArchive} aria-label={t("Скачать архивом")} disabled={remoteSel.length !== 1 || !localPath} title={t("Выбранная папка сервера одним архивом в текущую локальную папку")}>
                <ArchiveX size={15} /><span className="hidden @[1000px]:inline">{t("Скачать архивом")}</span>
              </Button>
              <Button onClick={upload} disabled={localSel.length === 0 || !remotePath} title={t("Загрузить выбранное на сервер")}>
                
                {t("На сервер")} <ArrowRight size={15} />
              </Button>
              <Button onClick={download} disabled={remoteSel.length === 0 || !localPath} title={t("Скачать выбранное в локальную папку")}>
                <ArrowLeft size={15} />  {t("С сервера")}
              </Button>
            </div>
          </div>
          {error && <p className="text-sm text-danger">{error}</p>}

          <div className="flex min-h-0 flex-1 gap-3">
            <FilePane kind="local" title={t("Этот компьютер")} path={localPath} onPath={setLocalPath} selection={localSel} onSelection={setLocalSel} />
            {serverId && (
              <FilePane
                key={serverId}
                kind="remote"
                title={t("Сервер")}
                serverId={serverId}
                path={remotePath}
                onPath={setRemotePath}
                selection={remoteSel}
                onSelection={setRemoteSel}
                dropActive={dropping}
                onOpenFile={(e) => setEditing(e.path)}
              />
            )}
          </div>
          <TaskPanel tasks={tasks} />
          {editing && serverId && <Editor key={editing} serverId={serverId} path={editing} onClose={() => setEditing(null)} />}
        </>
      )}
    </div>
  );
}

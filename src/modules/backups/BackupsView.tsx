import { useState } from "react";
import { Loader, Loading } from "../../components/Orb";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, Plus } from "lucide-react";
import { errorMessage } from "../../api/app";
import { backupsApi, parseEnv, SCHEDULES, type BackupJob, type JobInput } from "../../api/backups";
import { serversApi } from "../../api/servers";
import { ServerSelect } from "../../components/ServerSelect";
import { Button, Chip, Field, Input, Modal, Page, Select, Textarea } from "../../components/ui";
import { useUi } from "../../store/ui";
import { locale, t } from "../../i18n";

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function BackupsView() {
  const qc = useQueryClient();
  const setModule = useUi((s) => s.setActive);
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [pick, setPick] = useState<string | null>(null);
  const serverId = pick ?? servers.data?.[0]?.id ?? null;
  const jobs = useQuery({ queryKey: ["backup-jobs", serverId], enabled: !!serverId, queryFn: () => backupsApi.list(serverId!) });
  const [editing, setEditing] = useState<BackupJob | "new" | null>(null);
  const [details, setDetails] = useState<BackupJob | null>(null);
  const [secretShown, setSecretShown] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["backup-jobs"] });

  if (servers.data?.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-10">
        <div className="max-w-sm text-center">
          <ArchiveRestore size={30} strokeWidth={1.5} className="mx-auto mb-5 text-muted" />
          <h1 className="mb-2 text-lg font-medium">{t("Бэкапы")}</h1>
          <p className="mb-6 text-muted">{t("Сначала добавьте сервер.")}</p>
          <Button variant="primary" onClick={() => setModule("servers")}>{t("Добавить сервер")}</Button>
        </div>
      </div>
    );
  }

  return (
    <Page
      title={t("Бэкапы")}
      actions={
        <>
          <ServerSelect servers={servers.data} value={serverId} onChange={setPick} />
          <Button variant="primary" onClick={() => setEditing("new")} disabled={!serverId}>
            <Plus size={16} />  {t("Новое задание")}
          </Button>
        </>
      }
      note={jobs.data?.length === 0 ? t("Заданий пока нет. Бэкап настраивается один раз, дальше сервер делает его сам по расписанию (restic и systemd), даже когда приложение закрыто. Нужны root и установленный restic.") : undefined}
    >
      {jobs.isError && <p className="text-sm text-danger">{errorMessage(jobs.error)}</p>}
      <ul className="grid gap-4 xl:grid-cols-2">
        {jobs.data?.map((j) => (
          <li key={j.id}>
            <button onClick={() => setDetails(j)} className="w-full rounded-[30px] bg-panel p-5 text-left transition-colors duration-200 hover:bg-raised">
              <div className="flex items-center justify-between gap-3">
                <span className="truncate text-base font-medium">{j.name}</span>
                <Chip tone={j.installed ? (j.enabled ? "ok" : "warn") : "neutral"}>{j.installed ? (j.enabled ? t("Работает") : t("Выключено")) : t("Не установлено")}</Chip>
              </div>
              <p className="mt-3 truncate font-mono text-xs text-muted">{j.sources.join(", ")}</p>
              <p className="mt-1 truncate text-xs text-muted">→ {j.repoUrl}</p>
            </button>
          </li>
        ))}
      </ul>

      {editing && serverId && (
        <JobForm
          serverId={serverId}
          job={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(job, pwd) => {
            setEditing(null);
            refresh();
            if (pwd) setSecretShown(pwd);
            setDetails(job);
          }}
        />
      )}
      {details && <Details job={details} onClose={() => setDetails(null)} onEdit={() => { setEditing(details); setDetails(null); }} onChanged={refresh} />}
      {secretShown && (
        <Modal title={t("Пароль репозитория")} width="max-w-md" onClose={() => setSecretShown(null)} footer={<Button variant="primary" onClick={() => setSecretShown(null)}>{t("Я сохранил")}</Button>}>
          <p className="mb-3 text-sm">{t("Сохраните его в надёжном месте. Без пароля бэкапы не открыть, восстановить его нельзя.")}</p>
          <code className="block select-all break-all rounded-lg bg-bg p-3 font-mono text-xs">{secretShown}</code>
        </Modal>
      )}
    </Page>
  );
}

function JobForm({ serverId, job, onClose, onSaved }: { serverId: string; job: BackupJob | null; onClose: () => void; onSaved: (j: BackupJob, pwd: string | null) => void }) {
  const [name, setName] = useState(job?.name ?? "");
  const [sources, setSources] = useState(job?.sources.join("\n") ?? "");
  const [excludes, setExcludes] = useState(job?.excludes.join("\n") ?? "node_modules\n*.log\n.cache");
  const [repo, setRepo] = useState(job?.repoUrl ?? "");
  const [schedule, setSchedule] = useState(job?.schedule ?? SCHEDULES[0].value);
  const [ret, setRet] = useState(job?.retention ?? { daily: 7, weekly: 4, monthly: 6 });
  const [env, setEnv] = useState("");
  const [password, setPassword] = useState("");
  const [enabled, setEnabled] = useState(job?.enabled ?? true);
  const save = useMutation({
    mutationFn: () => {
      const input: JobInput = {
        id: job?.id, serverId, name, sources: lines(sources), excludes: lines(excludes), repoUrl: repo, schedule, retention: ret, enabled,
        password: password || null, env: env.trim() ? parseEnv(env) : null,
      };
      return backupsApi.save(input);
    },
    onSuccess: (r) => onSaved(r.job, r.generatedPassword),
  });
  const num = (k: keyof typeof ret) => (
    <Input type="number" min={0} value={ret[k]} onChange={(e) => setRet({ ...ret, [k]: Math.max(0, Number(e.target.value) || 0) })} />
  );
  return (
    <Modal title={job ? t("Задание бэкапа") : t("Новое задание бэкапа")} width="max-w-2xl" onClose={onClose}
      footer={<><Button onClick={onClose}>{t("Отмена")}</Button><Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>{t("Сохранить")}</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label={t("Название")}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Сайт и база")} />}</Field>
        <Field label={t("Папки на сервере")} hint={t("По одному абсолютному пути в строке.")}>{(id) => <Textarea id={id} rows={3} value={sources} onChange={(e) => setSources(e.target.value)} placeholder="/var/www" />}</Field>
        <Field label={t("Не копировать")} hint={t("Шаблоны, по одному в строке.")}>{(id) => <Textarea id={id} rows={3} value={excludes} onChange={(e) => setExcludes(e.target.value)} />}</Field>
        <Field label={t("Куда складывать (репозиторий restic)")} hint={t("Например /backup/site, sftp:user@host:/path, s3:s3.amazonaws.com/bucket. Свой же сервер как приёмник не защитит от его потери.")}>
          {(id) => <Input id={id} value={repo} onChange={(e) => setRepo(e.target.value)} className="font-mono" />}
        </Field>
        <Field label={t("Доступы приёмника (необязательно)")} hint={job?.envKeys.length ? t("Сохранено: {0}. Оставьте пустым, чтобы не менять.", job.envKeys.join(", ")) : t("Переменные KEY=VALUE по строке, например AWS_ACCESS_KEY_ID. Хранятся в Credential Manager.")}>
          {(id) => <Textarea id={id} rows={2} value={env} onChange={(e) => setEnv(e.target.value)} />}
        </Field>
        <Field label={t("Расписание")}>
          {(id) => (
            <Select id={id} value={schedule} onChange={setSchedule} options={[...(SCHEDULES.some((x) => x.value === schedule) ? [] : [{ value: schedule, label: schedule }]), ...SCHEDULES.map((x) => ({ value: x.value, label: x.label }))]} />
          )}
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("Хранить дневных")}>{() => num("daily")}</Field>
          <Field label={t("Недельных")}>{() => num("weekly")}</Field>
          <Field label={t("Месячных")}>{() => num("monthly")}</Field>
        </div>
        <Field label={t("Пароль репозитория")} hint={job ? t("Пусто: оставить прежний.") : t("Пусто: сгенерируем и покажем один раз.")}>
          {(id) => <Input id={id} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />  {t("Запускать по расписанию")}</label>
        {save.isError && <p className="text-sm text-danger">{errorMessage(save.error)}</p>}
      </div>
    </Modal>
  );
}

function Details({ job, onClose, onEdit, onChanged }: { job: BackupJob; onClose: () => void; onEdit: () => void; onChanged: () => void }) {
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [target, setTarget] = useState("");
  const [preview, setPreview] = useState<{ id: string; text: string } | null>(null);
  const status = useQuery({ queryKey: ["backup-status", job.id], enabled: job.installed, queryFn: () => backupsApi.status(job.id), refetchInterval: 8000, retry: false });
  const snaps = useQuery({ queryKey: ["backup-snaps", job.id], enabled: job.installed, queryFn: () => backupsApi.snapshots(job.id), retry: false });
  const act = useMutation({
    mutationFn: async (fn: () => Promise<string | void>) => fn(),
    onMutate: () => { setMsg(""); setErr(""); },
    onSuccess: (r) => { if (typeof r === "string") setMsg(r); status.refetch(); snaps.refetch(); onChanged(); },
    onError: (e) => setErr(errorMessage(e)),
  });
  const last = status.data?.last;
  return (
    <Modal title={job.name} width="max-w-3xl" onClose={onClose}
      footer={<>
        <Button variant="danger" onClick={() => {
          const uninstall = job.installed && window.confirm(t("Снять таймер и файлы задания с сервера? Сами бэкапы в репозитории останутся."));
          if (!window.confirm(t("Удалить задание? Пароль репозитория будет удалён из приложения: если он не сохранён отдельно, бэкапы не открыть."))) return;
          act.mutate(async () => { await backupsApi.remove(job.id, uninstall); onClose(); });
        }}>{t("Удалить")}</Button>
        <Button onClick={onEdit}>{t("Изменить")}</Button>
        <Button onClick={() => act.mutate(async () => { const p = await backupsApi.password(job.id); await navigator.clipboard.writeText(p); return t("Пароль репозитория скопирован в буфер обмена."); })}>{t("Копировать пароль")}</Button>
        <Button variant="primary" onClick={() => act.mutate(() => backupsApi.install(job.id))} disabled={act.isPending}>{job.installed ? t("Обновить на сервере") : t("Установить на сервер")}</Button>
      </>}>
      <div className="flex flex-col gap-4 text-sm">
        <p className="font-mono text-xs text-muted">{job.sources.join(", ")} → {job.repoUrl}</p>
        {msg && <p className="text-ok">{msg}</p>}
        {err && <p className="text-danger">{err}</p>}
        {!job.installed && <p className="text-muted">{t("Задание сохранено только в приложении. Нажмите «Установить на сервер»: появятся скрипт и таймер, репозиторий создастся, если его нет.")}</p>}
        {job.installed && (
          <section className="rounded-[24px] bg-panel p-4">
            <div className="mb-2 flex items-center gap-3">
              <h3 className="font-medium">{t("Состояние")}</h3>
              <Button className="ml-auto px-2 py-1 text-xs" disabled={act.isPending || status.data?.running} onClick={() => act.mutate(async () => { await backupsApi.runNow(job.id); return t("Запущено. Статус обновится через несколько секунд."); })}>{t("Запустить сейчас")}</Button>
            </div>
            {status.isError && <p className="text-danger">{errorMessage(status.error)}</p>}
            {status.data && (
              <ul className="space-y-1 text-muted">
                <li>{t("Таймер:")} {status.data.timerActive ? t("включён") : t("выключен")}{status.data.nextRun ? t(", следующий запуск {0}", status.data.nextRun) : ""}</li>
                {status.data.running && <li><Loader text={t("Сейчас идёт бэкап")} state="weaving" /></li>}
                <li>
                  
                  {t("Последний запуск:")} {last ? <span className={last.status === "error" ? "text-danger" : last.status === "partial" ? "text-accent" : "text-ok"}>{last.status === "ok" ? t("успешно") : last.status === "partial" ? t("с предупреждениями") : t("с ошибкой")}</span> : t("ещё не было")}
                  {last && `, ${new Date(last.finished).toLocaleString(locale())}`}
                </li>
              </ul>
            )}
            {status.data?.logTail && <pre className="mt-2 max-h-32 overflow-auto rounded bg-bg p-2 font-mono text-[11px] text-muted">{status.data.logTail}</pre>}
          </section>
        )}
        {job.installed && (
          <section className="rounded-[24px] bg-panel p-4">
            <h3 className="mb-2 font-medium">{t("Снимки")}</h3>
            {snaps.isPending && <Loading compact text={t("Загружаю")} />}
            {snaps.isError && <p className="text-danger">{errorMessage(snaps.error)}</p>}
            {snaps.data?.length === 0 && <p className="text-muted">{t("Снимков пока нет.")}</p>}
            <ul className="max-h-48 overflow-y-auto">
              {snaps.data?.map((s) => (
                <li key={s.id} className="flex items-center gap-3 py-1">
                  <span className="font-mono text-xs">{s.id}</span>
                  <span className="flex-1 truncate text-muted">{new Date(s.time).toLocaleString(locale())} · {s.paths.join(", ")}</span>
                  <Button className="px-2 py-1 text-xs" onClick={() => act.mutate(async () => { setPreview({ id: s.id, text: await backupsApi.ls(job.id, s.id) }); })}>{t("Содержимое")}</Button>
                  <Button className="px-2 py-1 text-xs" disabled={!target.trim()} title={target.trim() ? "" : t("Сначала укажите папку для восстановления")} onClick={() => {
                    if (window.confirm(t("Восстановить снимок {0} в {1}? Файлы с теми же путями внутри этой папки будут заменены.", s.id, target))) act.mutate(() => backupsApi.restore(job.id, s.id, target).then((o) => t("Восстановлено в {0}.\n{1}", target, o)));
                  }}>{t("Восстановить")}</Button>
                </li>
              ))}
            </ul>
            <div className="mt-3"><Field label={t("Папка для восстановления на сервере")} hint={t("Например /tmp/restore. Лучше новая папка, а не рабочая.")}>{(id) => <Input id={id} value={target} onChange={(e) => setTarget(e.target.value)} className="font-mono" placeholder="/tmp/restore" />}</Field></div>
            {preview && <pre className="mt-3 max-h-48 overflow-auto rounded bg-bg p-2 font-mono text-[11px] text-muted">{t("Снимок {0}, первые 300 строк:\n{1}", preview.id, preview.text)}</pre>}
          </section>
        )}
      </div>
    </Modal>
  );
}

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "../../api/app";
import { serversApi, type AuthType, type Server } from "../../api/servers";
import { Button, Field, Input, Modal, Select, Textarea } from "../../components/ui";
import { t } from "../../i18n";

const COLORS = ["#6ea8fe", "#4fc08d", "#f0b45a", "#f0616d", "#b48ead", "#7fd1d1"];

const AUTH_LABELS: Record<AuthType, string> = {
  get key() { return t("Приватный ключ"); },
  get password() { return t("Пароль"); },
  get agent() { return t("SSH-агент (скоро)"); },
};

export function ServerForm({ server, onClose }: { server?: Server; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(server?.name ?? "");
  const [host, setHost] = useState(server?.host ?? "");
  const [port, setPort] = useState(String(server?.port ?? 22));
  const [username, setUsername] = useState(server?.username ?? "root");
  const [authType, setAuthType] = useState<AuthType>(server?.authType === "agent" ? "key" : (server?.authType ?? "key"));
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [color, setColor] = useState(server?.color ?? COLORS[0]);
  const [jump, setJump] = useState(server?.jumpServerId ?? "");
  const all = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [tags, setTags] = useState((server?.tags ?? []).join(", "));

  const save = useMutation({
    mutationFn: () =>
      serversApi.save({
        id: server?.id,
        name,
        host,
        port: Number(port),
        username,
        authType,
        password: authType === "password" ? password : undefined,
        privateKey: authType === "key" ? privateKey : undefined,
        passphrase: authType === "key" ? passphrase : undefined,
        color,
        jumpServerId: jump || null,
        tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["servers"] });
      onClose();
    },
  });

  const editing = !!server;
  const secretHint = editing ? t("Оставьте пустым, чтобы не менять сохранённый.") : undefined;

  return (
    <Modal
      title={editing ? t("Изменить сервер") : t("Новый сервер")}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("Отмена")}</Button>
          <Button variant="primary" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? t("Сохраняю…") : t("Сохранить")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={t("Название")}>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Прод, основной VPS")} />}</Field>
        <div className="grid grid-cols-[1fr_96px] gap-3">
          <Field label={t("Адрес")}>{(id) => <Input id={id} value={host} onChange={(e) => setHost(e.target.value)} placeholder={t("203.0.113.10 или example.com")} />}</Field>
          <Field label={t("Порт")}>{(id) => <Input id={id} inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} />}</Field>
        </div>
        <Field label={t("Пользователь")}>{(id) => <Input id={id} value={username} onChange={(e) => setUsername(e.target.value)} />}</Field>

        <Field label={t("Способ входа")}>
          {(id) => (
            <Select id={id} value={authType} onChange={(v) => setAuthType(v as AuthType)} options={[{ value: "key", label: AUTH_LABELS.key }, { value: "password", label: AUTH_LABELS.password }]} />
          )}
        </Field>

        {authType === "password" ? (
          <Field label={t("Пароль")} hint={secretHint ?? t("Хранится в хранилище Windows, не в базе приложения.")}>
            {(id) => <Input id={id} type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
        ) : (
          <>
            <Field label={t("Приватный ключ")} hint={secretHint ?? t("Вставьте содержимое файла (-----BEGIN OPENSSH PRIVATE KEY-----). Хранится в хранилище Windows.")}>
              {(id) => <Textarea id={id} rows={5} spellCheck={false} value={privateKey} onChange={(e) => setPrivateKey(e.target.value)} />}
            </Field>
            <Field label={t("Парольная фраза ключа")} hint={t("Если ключ без фразы, оставьте пустым.")}>
              {(id) => <Input id={id} type="password" autoComplete="off" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />}
            </Field>
          </>
        )}

        <Field label={t("Подключаться через")} hint={t("Промежуточный сервер (jump host, ProxyJump): нужен, если этот сервер доступен только из внутренней сети. Ключ промежуточного сервера должен быть подтверждён.")}>
          {(id) => (
            <Select
              id={id}
              value={jump}
              onChange={(v) => setJump(v)}
              options={[{ value: "", label: t("Напрямую") }, ...(all.data ?? []).filter((s) => s.id !== server?.id).map((s) => ({ value: s.id, label: `${s.name} · ${s.host}` }))]}
            />
          )}
        </Field>

        <Field label={t("Теги")} hint={t("Через запятую: prod, web")}>
          {(id) => <Input id={id} value={tags} onChange={(e) => setTags(e.target.value)} />}
        </Field>

        <div className="flex items-center gap-2">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={t("Цвет {0}", c)}
              aria-pressed={color === c}
              onClick={() => setColor(c)}
              style={{ background: c }}
              className="h-6 w-6 rounded-full ring-offset-2 ring-offset-panel transition aria-pressed:ring-2 aria-pressed:ring-fg"
            />
          ))}
        </div>

        {save.isError && <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{errorMessage(save.error)}</p>}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

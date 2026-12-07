import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, KeyRound, Languages, Monitor, Moon, Palette, ShieldCheck, Sun } from "lucide-react";
import { errorMessage } from "../../api/app";
import { AI_PRESETS, aiApi, type AiProvider } from "../../api/ai";
import { Button, Card, Chip, Field, Input, Page, Select } from "../../components/ui";
import { Orb } from "../../components/Orb";
import { useTermSettings } from "../../store/termSettings";
import { useTheme, type ThemeMode } from "../../store/theme";
import { AlertsSettings, LockSettings } from "./ExtraSettings";
import { t, useLang, type Lang } from "../../i18n";

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-[22px] px-1 py-1.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]" />
      <span className="text-sm">
        {label}
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
    </label>
  );
}

function AiSettings() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ["ai-config"], queryFn: aiApi.getConfig });
  const [preset, setPreset] = useState("openai");
  const [provider, setProvider] = useState<AiProvider>("openai");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [autorun, setAutorun] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const c = cfg.data;
    if (!c) return;
    setProvider(c.provider);
    setBaseUrl(c.baseUrl);
    setModel(c.model);
    setAutorun(c.autorun);
    setPreset(AI_PRESETS.find((p) => p.baseUrl === c.baseUrl)?.id ?? "custom");
  }, [cfg.data]);

  const save = useMutation({
    mutationFn: () => aiApi.saveConfig({ provider, baseUrl: baseUrl.trim(), model: model.trim(), autorun, apiKey: apiKey.trim() || undefined }),
    onSuccess: () => {
      setApiKey("");
      setMsg({ ok: true, text: t("Сохранено. Ключ лежит в хранилище Windows, в приложении его больше не видно.") });
      qc.invalidateQueries({ queryKey: ["ai-config"] });
    },
    onError: (e) => setMsg({ ok: false, text: errorMessage(e) }),
  });
  const test = useMutation({
    mutationFn: async () => {
      await save.mutateAsync();
      return aiApi.chat([{ role: "user", content: t("Ответь одним словом: готов") }], null, false);
    },
    onSuccess: (turn) => setMsg({ ok: true, text: t("Работает. Ответ модели: «{0}»", turn.content.slice(0, 80)) }),
    onError: (e) => setMsg({ ok: false, text: errorMessage(e) }),
  });
  const clear = useMutation({
    mutationFn: aiApi.clearKey,
    onSuccess: () => {
      setMsg({ ok: true, text: t("Ключ удалён.") });
      qc.invalidateQueries({ queryKey: ["ai-config"] });
    },
  });

  function applyPreset(id: string) {
    setPreset(id);
    const p = AI_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setProvider(p.provider);
    if (p.baseUrl) setBaseUrl(p.baseUrl);
    if (p.model) setModel(p.model);
  }

  const busy = save.isPending || test.isPending;
  const local = baseUrl.startsWith("http://");

  return (
    <Card className="flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <Orb size={20} />
        <h2 className="text-base font-medium">{t("ИИ-помощник")}</h2>
        {cfg.data?.hasKey ? <Chip tone="ok"><Check size={11} />{t("ключ сохранён")}</Chip> : <Chip tone="warn">{t("ключ не задан")}</Chip>}
      </div>
      <p className="max-w-2xl text-sm leading-relaxed text-muted">
        
        {t("Помощник читает состояние сервера и предлагает команды. Свой доступ вы подключаете сами: подойдёт любой провайдер с API. Вывод команд и ваши вопросы отправляются выбранному провайдеру, пароли и ключи серверов не отправляются.")}
      </p>

      <div className="grid gap-4 md:grid-cols-2">
        <Field label={t("Провайдер")}>
          {(id) => <Select id={id} value={preset} onChange={applyPreset} options={AI_PRESETS.map((p) => ({ value: p.id, label: p.label }))} />}
        </Field>
        <Field label={t("Модель")} hint={t("Название из кабинета провайдера, например gpt-4o-mini или deepseek-chat")}>
          {(id) => <Input id={id} value={model} onChange={(e) => setModel(e.target.value)} placeholder={t("название модели")} />}
        </Field>
        <Field label={t("Адрес API")} hint={provider === "anthropic" ? t("Протокол Anthropic") : t("Протокол OpenAI: подходит большинству провайдеров. Заканчивается на /v1")}>
          {(id) => <Input id={id} value={baseUrl} onChange={(e) => { setBaseUrl(e.target.value); setPreset("custom"); }} placeholder="https://…" />}
        </Field>
        <Field label={t("API-ключ")} hint={cfg.data?.hasKey ? t("Оставьте пустым, чтобы не менять сохранённый") : local ? t("Для локального сервера (Ollama) ключ не нужен") : t("Из кабинета провайдера")}>
          {(id) => <Input id={id} type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={cfg.data?.hasKey ? "••••••••••••" : "sk-…"} />}
        </Field>
      </div>

      <Toggle
        checked={autorun}
        onChange={setAutorun}
        label={t("Запускать безопасные команды без вопроса")}
        hint={t("Только чтение: df, ls, systemctl status, docker ps и похожие. Всё остальное помощник запускает только после вашего подтверждения.")}
      />

      {msg && <p className={msg.ok ? "text-sm text-ok" : "text-sm text-danger"} role="status">{msg.text}</p>}

      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => { setMsg(null); save.mutate(); }} busy={save.isPending && !test.isPending} disabled={busy || !model.trim() || !baseUrl.trim()}>{t("Сохранить")}</Button>
        <Button onClick={() => { setMsg(null); test.mutate(); }} busy={test.isPending} disabled={busy || !model.trim() || !baseUrl.trim()} title={t("Сохранить и отправить пробный вопрос")}>
          {test.isPending ? t("Проверяю…") : t("Проверить связь")}
        </Button>
        {cfg.data?.hasKey && <Button variant="danger" onClick={() => clear.mutate()} disabled={clear.isPending}><KeyRound size={15} />{t("Удалить ключ")}</Button>}
      </div>
    </Card>
  );
}

function GuardSettings() {
  const { settings, save } = useTermSettings();
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <ShieldCheck size={18} className="text-muted" />
        <h2 className="text-base font-medium">{t("Терминал")}</h2>
      </div>
      <Toggle checked={settings.guard} onChange={(guard) => save({ ...settings, guard })} label={t("Предупреждать об опасных командах")} hint={t("Перед rm -r, форматированием диска, перезагрузкой и подобным покажу окно подтверждения. Это же касается команд ИИ.")} />
      <Toggle checked={settings.autoReconnect} onChange={(autoReconnect) => save({ ...settings, autoReconnect })} label={t("Переподключаться при обрыве")} hint={t("Если связь пропала, терминал сам попробует подключиться снова.")} />
    </Card>
  );
}

function ThemeSettings() {
  const mode = useTheme((s) => s.mode);
  const setMode = useTheme((s) => s.setMode);
  const opts: { id: ThemeMode; label: string; icon: ReactNode }[] = [
    { id: "dark", label: t("Тёмная"), icon: <Moon size={14} /> },
    { id: "light", label: t("Светлая"), icon: <Sun size={14} /> },
    { id: "system", label: t("Как в системе"), icon: <Monitor size={14} /> },
  ];
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Palette size={18} className="text-muted" />
        <h2 className="text-base font-medium">{t("Тема оформления")}</h2>
      </div>
      <p className="text-sm text-muted">{t("Применяется сразу, в том числе к терминалу и редактору файлов.")}</p>
      <div role="radiogroup" aria-label={t("Тема оформления")} className="inline-flex flex-wrap gap-1 self-start rounded-full bg-bg p-1">
        {opts.map((o) => (
          <button
            key={o.id}
            role="radio"
            aria-checked={mode === o.id}
            onClick={() => setMode(o.id)}
            className={`inline-flex h-9 items-center gap-2 rounded-full px-5 text-sm transition-colors ${mode === o.id ? "bg-fg font-medium text-bg" : "text-muted hover:text-fg"}`}
          >
            {o.icon}
            {o.label}
          </button>
        ))}
      </div>
    </Card>
  );
}

function LanguageSettings() {
  const { lang, setLang } = useLang();
  const opts: { id: Lang; label: string }[] = [
    { id: "ru", label: "Русский" },
    { id: "en", label: "English" },
  ];
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Languages size={18} className="text-muted" />
        <h2 className="text-base font-medium">{t("Язык интерфейса")}</h2>
      </div>
      <p className="text-sm text-muted">{t("Меняется сразу. На этом же языке отвечает ИИ-помощник.")}</p>
      <div role="radiogroup" aria-label={t("Язык интерфейса")} className="inline-flex gap-1 self-start rounded-full bg-bg p-1">
        {opts.map((o) => (
          <button
            key={o.id}
            role="radio"
            aria-checked={lang === o.id}
            onClick={() => setLang(o.id)}
            className={`h-9 rounded-full px-5 text-sm transition-colors ${lang === o.id ? "bg-fg font-medium text-bg" : "text-muted hover:text-fg"}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </Card>
  );
}

export function SettingsView() {
  return (
    <Page title={t("Настройки")}>
      <ThemeSettings />
      <LanguageSettings />
      <AiSettings />
      <GuardSettings />
      <AlertsSettings />
      <LockSettings />
    </Page>
  );
}

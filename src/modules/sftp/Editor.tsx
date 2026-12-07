import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader, Loading } from "../../components/Orb";
import { EditorView, basicSetup } from "codemirror";
import { EditorState, Prec, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { StreamLanguage, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { yaml } from "@codemirror/lang-yaml";
import { python } from "@codemirror/lang-python";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { markdown } from "@codemirror/lang-markdown";
import { sql } from "@codemirror/lang-sql";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { nginx } from "@codemirror/legacy-modes/mode/nginx";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { oneDark } from "@codemirror/theme-one-dark";
import { CheckCircle2, RotateCcw, X } from "lucide-react";
import { useTheme } from "../../store/theme";
import { errorMessage } from "../../api/app";
import { sftpApi } from "../../api/sftp";
import { Button } from "../../components/ui";
import { localCheck, remoteCheck, restoreCommand } from "../../lib/configCheck";
import { run } from "../../lib/remote";
import { locale, t } from "../../i18n";

function languageFor(path: string): Extension {
  const name = path.split("/").pop()!.toLowerCase();
  const ext = name.includes(".") ? name.split(".").pop()! : "";
  if (/nginx/.test(path) || ext === "conf" && /nginx|sites-/.test(path)) return StreamLanguage.define(nginx);
  switch (ext) {
    case "js": case "mjs": case "cjs": return javascript();
    case "ts": return javascript({ typescript: true });
    case "jsx": return javascript({ jsx: true });
    case "tsx": return javascript({ jsx: true, typescript: true });
    case "json": return json();
    case "yml": case "yaml": return yaml();
    case "py": return python();
    case "html": case "htm": return html();
    case "css": return css();
    case "md": return markdown();
    case "sql": return sql();
    case "sh": case "bash": case "zsh": case "service": case "timer": return StreamLanguage.define(shell);
    case "toml": return StreamLanguage.define(toml);
    case "env": case "ini": case "cfg": case "conf": case "properties": return StreamLanguage.define(properties);
  }
  if (name === ".bashrc" || name === ".profile" || name === ".bash_profile") return StreamLanguage.define(shell);
  return [];
}

const makeTheme = (dark: boolean) => EditorView.theme(
  {
    "&": { height: "100%", backgroundColor: "var(--color-panel)", color: "var(--color-fg)", fontSize: "13px" },
    ".cm-scroller": { fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace' },
    ".cm-gutters": { backgroundColor: "var(--color-panel)", color: "var(--color-dim)", border: "none", paddingLeft: "10px" },
    ".cm-content": { padding: "12px 0" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: dark ? "rgba(255,255,255,0.04)" : "rgba(20,22,26,0.05)" },
    "&.cm-focused .cm-cursor": { borderLeftColor: "var(--accent)" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: dark ? "#2c3a55 !important" : "#cfe0ff !important" },
    ".cm-panels": { backgroundColor: "var(--color-panel)", color: "var(--color-fg)" },
    "&.cm-focused": { outline: "none" },
  },
  { dark },
);

export function Editor({ serverId, path, onClose }: { serverId: string; path: string; onClose: () => void }) {
  const qc = useQueryClient();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const light = useTheme((s) => s.light);
  const [dirty, setDirty] = useState(false);
  const [backup, setBackup] = useState(true);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const backupRef = useRef(backup);
  backupRef.current = backup;
  const [check, setCheck] = useState<{ label: string; ok: boolean; out: string; canRestore: boolean } | "running" | null>(null);
  const [restoring, setRestoring] = useState(false);

  const file = useQuery({
    queryKey: ["file", serverId, path],
    queryFn: () => sftpApi.readText(serverId, path),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
  });

  const save = useMutation({
    mutationFn: async (text: string) => {
      const bad = localCheck(path, text);
      if (bad && !window.confirm(t("В файле ошибка: {0}. Сохранить всё равно?", bad))) throw new Error(t("Сохранение отменено: исправьте ошибку в файле"));
      const withBackup = backupRef.current;
      await sftpApi.writeText(serverId, path, text, withBackup);
      return withBackup;
    },
    onSuccess: async (withBackup) => {
      setDirty(false);
      setSavedAt(new Date().toLocaleTimeString(locale()));
      qc.invalidateQueries({ queryKey: ["fs", "remote", serverId] });
      const rc = remoteCheck(path);
      if (!rc) return setCheck(null);
      setCheck("running");
      const r = await run(serverId, rc.command, 30).catch((e) => ({ ok: false, stdout: "", stderr: "", error: errorMessage(e) }));
      setCheck({ label: rc.label, ok: r.ok, out: [r.stdout, r.stderr, r.error].filter(Boolean).join("\n").trim(), canRestore: withBackup });
    },
  });
  const saveRef = useRef(save.mutate);
  saveRef.current = save.mutate;

  useEffect(() => {
    if (file.data === undefined || !hostRef.current) return;
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: file.data,
        extensions: [
          basicSetup,
          ...(light ? [syntaxHighlighting(defaultHighlightStyle, { fallback: true }), Prec.highest(makeTheme(false))] : [oneDark, Prec.highest(makeTheme(true))]),
          languageFor(path),
          keymap.of([{ key: "Mod-s", preventDefault: true, run: (v) => (saveRef.current(v.state.doc.toString()), true) }]),
          EditorView.updateListener.of((u) => u.docChanged && setDirty(true)),
        ],
      }),
    });
    viewRef.current = view;
    view.focus();
    return () => view.destroy();
  }, [file.data, path, light]);

  async function restore() {
    setRestoring(true);
    const r = await run(serverId, restoreCommand(path), 30).catch((e) => ({ ok: false, stdout: "", stderr: "", error: errorMessage(e) }));
    setRestoring(false);
    if (!r.ok) return setCheck((c) => (c && c !== "running" ? { ...c, out: r.error || r.stderr || c.out } : c));
    setCheck(null);
    setDirty(false);
    await file.refetch();
  }

  function close() {
    if (dirty && !window.confirm(t("Есть несохранённые изменения. Закрыть без сохранения?"))) return;
    onClose();
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col bg-bg" role="dialog" aria-label={t("Редактор: {0}", path)}>
      <div className="flex items-center gap-3 border-b border-line bg-panel px-4 py-2">
        <span className="min-w-0 flex-1 truncate font-mono text-sm">
          {path}
          {dirty && <span className="ml-2 text-accent" title={t("Есть несохранённые изменения")}>●</span>}
        </span>
        {savedAt && !dirty && <span className="text-xs text-muted">{t("Сохранено в")} {savedAt}</span>}
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} />
          
          {t("Оставлять копию .bak")}
        </label>
        <Button variant="primary" disabled={!dirty || save.isPending} onClick={() => viewRef.current && save.mutate(viewRef.current.state.doc.toString())}>
          
          {t("Сохранить")}
        </Button>
        <button onClick={close} aria-label={t("Закрыть редактор")} className="rounded-md p-1.5 text-muted hover:bg-raised hover:text-fg">
          <X size={16} />
        </button>
      </div>
      {check === "running" && <p className="border-b border-line px-4 py-2 text-sm text-muted"><Loader text={t("Проверяю конфиг на сервере")} state="solving" /></p>}
      {check && check !== "running" && (
        check.ok ? (
          <p className="flex items-center gap-2 border-b border-line bg-ok/10 px-4 py-2 text-sm text-ok"><CheckCircle2 size={15} />{t("Проверка {0}: ошибок нет", check.label)}</p>
        ) : (
          <div className="flex flex-col gap-2 border-b border-line bg-danger/10 px-4 py-3 text-sm text-danger">
            <div className="flex items-center gap-3">
              <span className="min-w-0 flex-1 font-medium">{t("Проверка {0} нашла ошибку. Файл уже сохранён на сервере.", check.label)}</span>
              {check.canRestore && <Button onClick={() => void restore()} busy={restoring}><RotateCcw size={14} />{t("Вернуть прежнюю версию")}</Button>}
            </div>
            {check.out && <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-bg px-3.5 py-2.5 font-mono text-xs text-fg">{check.out}</pre>}
          </div>
        )
      )}
      {save.isError && <p className="border-b border-line bg-danger/10 px-4 py-2 text-sm text-danger">{errorMessage(save.error)}</p>}
      <div className="min-h-0 flex-1 p-4 pt-3">
        <div className="h-full overflow-hidden rounded-[26px] bg-panel">
        {file.isPending && <Loading text={t("Открываю файл")} />}
        {file.isError && (
          <div className="p-5 text-sm">
            <p className="mb-4 text-danger">{errorMessage(file.error)}</p>
            <Button onClick={onClose}>{t("Закрыть")}</Button>
          </div>
        )}
        <div ref={hostRef} className="h-full" />
        </div>
      </div>
    </div>,
    document.body,
  );
}

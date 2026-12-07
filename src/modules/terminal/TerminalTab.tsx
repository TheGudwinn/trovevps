import { useEffect, useRef, useState } from "react";
import { Channel } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { errorMessage } from "../../api/app";
import { decodeBase64, terminalApi, type TermEvent } from "../../api/terminal";
import { DangerConfirm } from "../../components/DangerConfirm";
import { Loader } from "../../components/Orb";
import { Button } from "../../components/ui";
import { useQuery } from "@tanstack/react-query";
import { serversApi } from "../../api/servers";
import { checkDanger } from "../../lib/danger";
import { isProd } from "../../lib/prod";
import { useTermSettings } from "../../store/termSettings";
import { useTheme } from "../../store/theme";
import { termWriters, type TermTab } from "../../store/terminals";
import { t } from "../../i18n";

const termTheme = (light: boolean) =>
  light
    ? {
        background: "#ffffff", foreground: "#15171a", cursor: "#15171a", selectionBackground: "#cfd3d8",
        black: "#15171a", red: "#c4281c", green: "#1a7f37", yellow: "#8a6100", blue: "#1f5fbf", magenta: "#9a3fa8", cyan: "#0b7285", white: "#6b7078",
        brightBlack: "#5b6068", brightRed: "#d83a2e", brightGreen: "#1f8f3f", brightYellow: "#9a6b00", brightBlue: "#2f6fd0", brightMagenta: "#ab4fb8", brightCyan: "#1387a0", brightWhite: "#15171a",
      }
    : {
        background: "#17181a", foreground: "#f5f5f6", cursor: "#ffffff", selectionBackground: "#3a3d42",
        black: "#2b2d31", red: "#ff6b60", green: "#7ee787", yellow: "#e3c46b", blue: "#79a8ff", magenta: "#d79bff", cyan: "#6fd8e6", white: "#d4d6da",
        brightBlack: "#6b7078", brightRed: "#ff8a80", brightGreen: "#9af5a1", brightYellow: "#f0d98a", brightBlue: "#9dc0ff", brightMagenta: "#e5b8ff", brightCyan: "#92e6f0", brightWhite: "#ffffff",
      };

export function TerminalTab({ tab, active, shown = active, split = false, onFocus }: { tab: TermTab; active: boolean; shown?: boolean; split?: boolean; onFocus?: () => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const [status, setStatus] = useState<"connecting" | "open" | "closed" | "error">("connecting");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [retryIn, setRetryIn] = useState<number | null>(null);
  const [pending, setPending] = useState<{ text: string; command: string; reason: string } | null>(null);
  const { settings } = useTermSettings();
  const serverList = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const prod = isProd(serverList.data?.find((x) => x.id === tab.serverId));
  // на prod защита включена всегда, независимо от настройки
  const settingsRef = useRef({ ...settings, guard: settings.guard || prod });
  settingsRef.current = { ...settings, guard: settings.guard || prod };
  const retries = useRef(0);
  const sendRef = useRef<(t: string) => void>(() => {});

  // Обратный отсчёт до автоматического переподключения.
  useEffect(() => {
    if (retryIn === null) return;
    if (retryIn <= 0) {
      setRetryIn(null);
      setAttempt((a) => a + 1);
      return;
    }
    const t = setTimeout(() => setRetryIn((n) => (n === null ? null : n - 1)), 1000);
    return () => clearTimeout(t);
  }, [retryIn]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setStatus("connecting");
    setError("");
    setRetryIn(null);

    const term = new Terminal({
      fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      theme: termTheme(useTheme.getState().light),
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    // Эти сочетания обрабатывает приложение (новая и закрытая вкладка), а не оболочка сервера.
    term.attachCustomKeyEventHandler((e) => !(e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "t" || e.key === "w")));

    let sessionId: string | null = null;
    let disposed = false;

    const safeFit = () => {
      if (host.clientWidth === 0 || host.clientHeight === 0) return;
      fit.fit();
      if (sessionId) terminalApi.resize(sessionId, term.cols, term.rows).catch(() => {});
    };
    safeFit();

    const channel = new Channel<TermEvent>();
    channel.onmessage = (ev) => {
      if (ev.type === "data") {
        term.write(decodeBase64(ev.data));
      } else {
        sessionId = null;
        setStatus("closed");
        const dropped = ev.code === null;
        term.write(`\r\n\x1b[90m[${dropped ? t("соединение оборвалось") : t("сессия завершена")}${ev.code ? t(", код {0}", ev.code) : ""}]\x1b[0m\r\n`);
        if (dropped && settingsRef.current.autoReconnect && retries.current < 5 && !disposed) {
          retries.current += 1;
          setRetryIn(Math.min(30, 2 ** retries.current));
        }
      }
    };

    terminalApi
      .open(tab.serverId, term.cols, term.rows, tab.tmux, channel)
      .then((id) => {
        if (disposed) {
          terminalApi.close(id).catch(() => {});
          return;
        }
        sessionId = id;
        retries.current = 0;
        setStatus("open");
        termWriters.register(tab.id, (text) => {
          if (sessionId) terminalApi.write(sessionId, text).catch(() => {});
          term.focus();
        });
        safeFit();
        term.focus();
      })
      .catch((e) => {
        if (disposed) return;
        setStatus("error");
        setError(errorMessage(e));
      });

    const send = (d: string) => {
      if (sessionId) terminalApi.write(sessionId, d).catch(() => {});
    };
    sendRef.current = send;
    // Отслеживаем набираемую строку, чтобы перед Enter показать предупреждение об опасной команде.
    let line = "";
    const dataSub = term.onData((data) => {
      if (settingsRef.current.guard) {
        const extra = settingsRef.current.extra;
        if (data === "\r") {
          const typed = line;
          line = "";
          const d = checkDanger(typed, extra);
          if (d) {
            setPending({ text: "\r", command: typed, reason: d.reason });
            return;
          }
        } else if (data === "\x7f") {
          line = line.slice(0, -1);
        } else if (data === "\x03" || data === "\x15") {
          line = "";
        } else if (data.length > 1 && !data.startsWith("\x1b")) {
          const whole = line + data;
          if (/[\r\n]/.test(data)) {
            const d = checkDanger(whole, extra);
            line = "";
            if (d) {
              setPending({ text: data, command: whole, reason: d.reason });
              return;
            }
          } else {
            line = whole;
          }
        } else if (data.length === 1 && data >= " ") {
          line += data;
        }
      }
      send(data);
    });
    const ro = new ResizeObserver(safeFit);
    ro.observe(host);

    return () => {
      disposed = true;
      termWriters.unregister(tab.id);
      ro.disconnect();
      dataSub.dispose();
      term.dispose();
      termRef.current = null;
      if (sessionId) terminalApi.close(sessionId).catch(() => {});
    };
  }, [tab.id, tab.serverId, tab.tmux, attempt]);

  useEffect(() => {
    if (active) termRef.current?.focus();
  }, [active]);

  const light = useTheme((s) => s.light);
  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = termTheme(light);
  }, [light]);

  return (
    <div className={`relative h-full min-w-0 flex-1 overflow-hidden rounded-[22px] ${split ? "p-px" : ""}`} hidden={!shown} onMouseDownCapture={onFocus}>
      <div ref={hostRef} className="h-full w-full p-3" />
      {split && <span aria-hidden className={`pointer-events-none absolute inset-0 rounded-[22px] border transition-colors duration-200 ${active ? "border-dim" : "border-line"}`} />}
      {status === "connecting" && <div className="absolute left-5 top-4"><Loader text={t("Подключаюсь")} state="connecting" /></div>}
      {status === "error" && (
        <div className="absolute inset-0 flex items-center justify-center bg-bg/90 p-8">
          <div className="max-w-md text-center">
            <p className="mb-4 text-danger">{error}</p>
            <Button onClick={() => setAttempt((a) => a + 1)}>{t("Повторить")}</Button>
          </div>
        </div>
      )}
      {status === "closed" && (
        <div className="absolute bottom-4 right-5 flex items-center gap-3">
          {retryIn !== null && <span className="rounded-full bg-raised px-4 py-2"><Loader text={t("Переподключаюсь через {0} с", retryIn)} state="breathing" /></span>}
          <Button onClick={() => setAttempt((a) => a + 1)}>{t("Подключиться сейчас")}</Button>
        </div>
      )}
      {pending && (
        <DangerConfirm
          command={pending.command}
          reason={pending.reason}
          onCancel={() => {
            sendRef.current("\x03");
            setPending(null);
          }}
          onConfirm={() => {
            sendRef.current(pending.text);
            setPending(null);
          }}
        />
      )}
    </div>
  );
}

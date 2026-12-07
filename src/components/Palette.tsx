import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CornerDownLeft, Search, Server as ServerIcon, TerminalSquare, Zap } from "lucide-react";
import { serversApi } from "../api/servers";
import { snippetsApi } from "../api/terminal";
import { useTerms } from "../store/terminals";
import { termWriters } from "../store/terminals";
import { useUi, type ModuleId } from "../store/ui";
import { t } from "../i18n";

interface Item {
  id: string;
  label: string;
  hint?: string;
  group: string;
  icon: React.ReactNode;
  run: () => void;
}

const SECTIONS: { id: ModuleId; label: string }[] = [
  { id: "servers", get label() { return t("Серверы"); } },
  { id: "sftp", get label() { return t("Файлы (SFTP)"); } },
  { id: "terminal", get label() { return t("Терминал"); } },
  { id: "bulk", get label() { return t("Массовые команды"); } },
  { id: "git", get label() { return t("Git-проекты"); } },
  { id: "backups", get label() { return t("Бэкапы"); } },
  { id: "dashboard", get label() { return t("Дашборд"); } },
  { id: "projects", get label() { return t("Проекты на сервере"); } },
  { id: "ai", get label() { return t("ИИ-помощник"); } },
  { id: "settings", get label() { return t("Настройки"); } },
  { id: "audit", get label() { return t("Журнал"); } },
  { id: "diagnose", get label() { return t("Диагностика"); } },
  { id: "domains", get label() { return t("Домены и SSL"); } },
  { id: "setup", get label() { return t("Настройка"); } },
  { id: "docker", get label() { return t("Docker"); } },
  { id: "cron", get label() { return t("Расписание"); } },
  { id: "tunnels", get label() { return t("Туннели"); } },
  { id: "logs", get label() { return t("Логи"); } },
];

/** Ctrl+K: быстрый переход к разделам, серверам и сниппетам. */
export function Palette() {
  const { paletteOpen, setPalette, setActive } = useUi();
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list, enabled: paletteOpen });
  const snippets = useQuery({ queryKey: ["snippets", null], queryFn: () => snippetsApi.list(null), enabled: paletteOpen });
  const { tabs, activeId, add } = useTerms();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette(!useUi.getState().paletteOpen);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setPalette]);

  useEffect(() => {
    if (paletteOpen) {
      setQ("");
      setSel(0);
    }
  }, [paletteOpen]);

  const items = useMemo<Item[]>(() => {
    const close = () => setPalette(false);
    const out: Item[] = SECTIONS.map((s) => ({
      id: `go-${s.id}`,
      label: s.label,
      group: t("Разделы"),
      icon: <CornerDownLeft size={15} />,
      run: () => {
        setActive(s.id);
        close();
      },
    }));
    for (const s of servers.data ?? []) {
      out.push({
        id: `term-${s.id}`,
        label: t("Терминал: {0}", s.name),
        hint: `${s.username}@${s.host}`,
        group: t("Серверы"),
        icon: <TerminalSquare size={15} />,
        run: () => {
          add({ serverId: s.id, title: s.name, color: s.color, tmux: false });
          setActive("terminal");
          close();
        },
      });
      out.push({
        id: `files-${s.id}`,
        label: t("Файлы: {0}", s.name),
        hint: s.host,
        group: t("Серверы"),
        icon: <ServerIcon size={15} />,
        run: () => {
          setActive("sftp");
          close();
        },
      });
    }
    const activeTab = tabs.find((t) => t.id === activeId);
    for (const sn of snippets.data ?? []) {
      out.push({
        id: `sn-${sn.id}`,
        label: sn.title,
        hint: activeTab ? sn.command : t("откройте терминал, чтобы вставить"),
        group: t("Сниппеты"),
        icon: <Zap size={15} />,
        run: () => {
          if (activeTab) {
            setActive("terminal");
            termWriters.write(activeTab.id, sn.command);
          }
          close();
        },
      });
    }
    return out;
  }, [servers.data, snippets.data, tabs, activeId, add, setActive, setPalette]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return items.filter((i) => i.group === t("Разделы")).concat(items.filter((i) => i.group !== t("Разделы")).slice(0, 8));
    return items.filter((i) => `${i.label} ${i.hint ?? ""}`.toLowerCase().includes(needle)).slice(0, 30);
  }, [items, q]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  if (!paletteOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 pt-[14vh] backdrop-blur-sm" onMouseDown={() => setPalette(false)} role="presentation">
      <div
        role="dialog"
        aria-label={t("Быстрый поиск")}
        className="w-full max-w-xl overflow-hidden rounded-[30px] bg-panel shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") setPalette(false);
          else if (e.key === "ArrowDown") {
            e.preventDefault();
            setSel((s) => Math.min(shown.length - 1, s + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setSel((s) => Math.max(0, s - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            shown[sel]?.run();
          }
        }}
      >
        <div className="flex items-center gap-3 border-b border-line/60 px-5 py-4">
          <Search size={17} className="text-muted" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Сервер, раздел или сниппет…")} aria-label={t("Поиск")} className="flex-1 bg-transparent text-base outline-none placeholder:text-muted" />
          <kbd className="rounded-full bg-raised px-2.5 py-1 text-[11px] text-muted">Esc</kbd>
        </div>
        <ul ref={listRef} className="max-h-[50vh] overflow-y-auto p-2">
          {shown.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">{t("Ничего не найдено")}</li>}
          {shown.map((it, i) => (
            <li key={it.id} data-i={i}>
              <button
                onMouseMove={() => setSel(i)}
                onClick={it.run}
                aria-selected={i === sel}
                className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-left text-sm text-muted transition-colors aria-selected:bg-raised aria-selected:text-fg"
              >
                <span className="shrink-0">{it.icon}</span>
                <span className="truncate text-fg">{it.label}</span>
                {it.hint && <span className="ml-auto max-w-[45%] truncate font-mono text-xs">{it.hint}</span>}
                <span className="shrink-0 text-[11px] opacity-60">{it.group}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

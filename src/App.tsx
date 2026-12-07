import { ErrorBoundary } from "./components/ErrorBoundary";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X, Server, TerminalSquare, FolderTree, GitBranch, ArchiveRestore, Activity, ScrollText, Layers, Command, Boxes, Sparkles, Settings, Ellipsis, Languages, FileText, Container, CalendarClock, Wand2, Globe, Stethoscope, ArrowRightLeft } from "lucide-react";
import { appApi } from "./api/app";
import { useUi, type ModuleId } from "./store/ui";
import { Palette } from "./components/Palette";
import { TooltipHost } from "./components/Tooltip";
import { BulkView } from "./modules/bulk/BulkView";
import { ProjectsView } from "./modules/projects/ProjectsView";
import { AiView } from "./modules/ai/AiView";
import { SettingsView } from "./modules/settings/SettingsView";
import { ServersView } from "./modules/servers/ServersView";
import { BackupsView } from "./modules/backups/BackupsView";
import { AuditView } from "./modules/audit/AuditView";
import { DashboardView } from "./modules/dashboard/DashboardView";
import { GitView } from "./modules/git/GitView";
import { SftpView } from "./modules/sftp/SftpView";
import { TerminalView } from "./modules/terminal/TerminalView";
import { DiagnoseView } from "./modules/diagnose/DiagnoseView";
import { DomainsView } from "./modules/domains/DomainsView";
import { SetupView } from "./modules/setup/SetupView";
import { DockerView } from "./modules/docker/DockerView";
import { CronView } from "./modules/cron/CronView";
import { TunnelsView, startTunnelWatchdog } from "./modules/tunnels/TunnelsView";
import { initTheme } from "./store/theme";
import { LogsView } from "./modules/logs/LogsView";
import { AlertsBell, useAlertsPoller } from "./modules/alerts/Alerts";
import { LockButton, LockScreen, useAutoLock } from "./modules/lock/LockScreen";
import { t, useLang } from "./i18n";

/** Главное остаётся на панели, остальное прячется в «Ещё», чтобы слева не было стены кнопок. */
const MORE_IDS: ModuleId[] = ["bulk", "git", "backups", "diagnose", "domains", "setup", "docker", "cron", "tunnels", "logs", "audit"];

const MODULES: { id: ModuleId; label: string; icon: typeof Server; pro?: boolean }[] = [
  { id: "servers", get label() { return t("Серверы"); }, icon: Server },
  { id: "sftp", get label() { return t("Файлы"); }, icon: FolderTree },
  { id: "terminal", get label() { return t("Терминал"); }, icon: TerminalSquare },
  { id: "bulk", get label() { return t("Массово"); }, icon: Layers },
  { id: "git", label: "Git", icon: GitBranch },
  { id: "backups", get label() { return t("Бэкапы"); }, icon: ArchiveRestore },
  { id: "dashboard", get label() { return t("Дашборд"); }, icon: Activity },
  { id: "projects", get label() { return t("Проекты"); }, icon: Boxes },
  { id: "ai", get label() { return t("ИИ"); }, icon: Sparkles },
  { id: "diagnose", get label() { return t("Диагностика"); }, icon: Stethoscope },
  { id: "domains", get label() { return t("Домены и SSL"); }, icon: Globe },
  { id: "setup", get label() { return t("Настройка"); }, icon: Wand2 },
  { id: "docker", label: "Docker", icon: Container },
  { id: "cron", get label() { return t("Расписание"); }, icon: CalendarClock },
  { id: "tunnels", get label() { return t("Туннели"); }, icon: ArrowRightLeft },
  { id: "logs", get label() { return t("Логи"); }, icon: FileText },
  { id: "audit", get label() { return t("Журнал"); }, icon: ScrollText },
  { id: "settings", get label() { return t("Настройки"); }, icon: Settings },
];

export default function App() {
  const { active, setActive, setAccent, setPalette } = useUi();
  useAlertsPoller();
  useEffect(() => startTunnelWatchdog(), []);
  useEffect(() => initTheme(), []);
  useAutoLock();
  const { lang, setLang } = useLang(); // подписка: при смене языка всё дерево перерисуется
  const main = MODULES.filter((m) => !MORE_IDS.includes(m.id) && m.id !== "settings");
  const more = MODULES.filter((m) => MORE_IDS.includes(m.id));
  const settingsModule = MODULES.find((m) => m.id === "settings")!;
  const [moreOpen, setMoreOpen] = useState(false);
  const [morePos, setMorePos] = useState({ top: 0 });
  const moreRef = useRef<HTMLButtonElement>(null);
  const moreActive = more.find((m) => m.id === active);
  useEffect(() => {
    if (!moreOpen) return;
    const away = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".more-pop, .rail-more")) setMoreOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setMoreOpen(false);
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", key);
    };
  }, [moreOpen]);
  const info = useQuery({ queryKey: ["app-info"], queryFn: appApi.info });
  const accent = useQuery({ queryKey: ["setting", "accent"], queryFn: () => appApi.getSetting("accent") });

  useEffect(() => {
    if (accent.data) setAccent(accent.data);
  }, [accent.data, setAccent]);

  const current = MODULES.find((m) => m.id === active)!;

  // индикатор едет к выбранному пункту
  const railRef = useRef<HTMLElement>(null);
  const [ind, setInd] = useState<{ y: number; h: number } | null>(null);
  const [indReady, setIndReady] = useState(false);
  useLayoutEffect(() => {
    const el = railRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!el) return;
    setInd({ y: el.offsetTop, h: el.offsetHeight });
    const t = requestAnimationFrame(() => setIndReady(true));
    return () => cancelAnimationFrame(t);
  }, [active]);

  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    try {
      const w = getCurrentWindow();
      const sync = () => w.isMaximized().then(setMaximized).catch(() => {});
      sync();
      const un = w.onResized(sync);
      return () => void un.then((f) => f());
    } catch {
      /* вне Tauri (проверка в браузере) */
    }
  }, []);
  const win = (f: (w: ReturnType<typeof getCurrentWindow>) => Promise<void>) => () => {
    try {
      void f(getCurrentWindow());
    } catch {
      /* вне Tauri */
    }
  };

  return (
    <div className={`shell ${maximized ? "maximized" : ""}`}>
      <header className="topbar" data-tauri-drag-region>
        <img src="/logo.svg" alt="" className="h-6 w-auto shrink-0" data-tauri-drag-region draggable={false} />
        <div className="brand" data-tauri-drag-region aria-label="TroveVPS">
          <span>T R O V E</span>
          <span>V P S</span>
        </div>
        <div className="flex-1" data-tauri-drag-region />
        <button className="top-sftp" onClick={() => setPalette(true)} title={t("Быстрый поиск (Ctrl+K)")} aria-label={t("Быстрый поиск")}>
          <Command size={15} /> Ctrl K
        </button>
        <button className="top-sftp" onClick={() => setActive("sftp")} title={t("Файлы: SFTP")}>
          <FolderTree size={16} /> SFTP
        </button>
        <AlertsBell />
        <LockButton />
        <button className="top-sftp" onClick={() => setLang(lang === "ru" ? "en" : "ru")} title={t("Язык интерфейса")} aria-label={t("Язык интерфейса")}>
          <Languages size={15} /> {lang === "ru" ? "RU" : "EN"}
        </button>
        {info.data && <span className="chip-v">v{info.data.version}</span>}
        <div className="winctl">
          <button className="winbtn" aria-label={t("Свернуть")} onClick={win((w) => w.minimize())}>
            <Minus size={16} />
          </button>
          <button className="winbtn" aria-label={maximized ? t("Восстановить") : t("Развернуть")} onClick={win((w) => w.toggleMaximize())}>
            {maximized ? <Copy size={13} /> : <Square size={13} />}
          </button>
          <button className="winbtn winbtn-close" aria-label={t("Закрыть")} onClick={win((w) => w.close())}>
            <X size={17} />
          </button>
        </div>
      </header>
      <div className="body">
        <nav ref={railRef} className="rail" aria-label="TroveVPS">
          <span
            className={`rail-ind ${indReady ? "rail-ind-ready" : ""}`}
            aria-hidden="true"
            style={ind ? { transform: `translateY(${ind.y}px)`, height: ind.h, opacity: 1 } : { opacity: 0 }}
          />
          {main.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setActive(id)} aria-current={active === id ? "page" : undefined} className="rail-item">
              <Icon size={20} strokeWidth={1.75} />
              <span>{label}</span>
            </button>
          ))}
          <button
            ref={moreRef}
            className="rail-item rail-more"
            aria-current={moreActive ? "page" : undefined}
            aria-expanded={moreOpen}
            aria-haspopup="menu"
            onClick={() => {
              const r = moreRef.current?.getBoundingClientRect();
              if (r) {
                // Меню должно целиком помещаться в окно: поднимаем его, если снизу не хватает места.
                const h = more.length * 44 + 16;
                setMorePos({ top: Math.max(8, Math.min(r.top - 40, window.innerHeight - h - 8)) });
              }
              setMoreOpen((o) => !o);
            }}
          >
            {moreActive ? <moreActive.icon size={20} strokeWidth={1.75} /> : <Ellipsis size={20} strokeWidth={1.75} />}
            <span>{moreActive ? moreActive.label : t("Ещё")}</span>
          </button>
          <button onClick={() => setActive("settings")} aria-current={active === "settings" ? "page" : undefined} className="rail-item rail-bottom">
            <settingsModule.icon size={20} strokeWidth={1.75} />
            <span>{settingsModule.label}</span>
          </button>
          {moreOpen && (
            <div className="more-pop" role="menu" style={{ top: morePos.top }}>
              {more.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  role="menuitem"
                  className="more-item"
                  aria-current={active === id ? "page" : undefined}
                  onClick={() => {
                    setActive(id);
                    setMoreOpen(false);
                  }}
                >
                  <Icon size={17} strokeWidth={1.75} />
                  {label}
                </button>
              ))}
            </div>
          )}
        </nav>

      <main className="page">
        {/* Терминалы остаются смонтированными, чтобы сессии не обрывались при смене раздела. */}
        <TerminalView visible={active === "terminal"} />
        <SftpView visible={active === "sftp"} />
        <ErrorBoundary key={active}>
        {active === "servers" ? (
          <ServersView />
        ) : active === "diagnose" ? (
          <DiagnoseView />
        ) : active === "domains" ? (
          <DomainsView />
        ) : active === "setup" ? (
          <SetupView />
        ) : active === "docker" ? (
          <DockerView />
        ) : active === "tunnels" ? (
          <TunnelsView />
        ) : active === "cron" ? (
          <CronView />
        ) : active === "logs" ? (
          <LogsView />
        ) : active === "audit" ? (
          <AuditView />
        ) : active === "dashboard" ? (
          <DashboardView />
        ) : active === "bulk" ? (
          <BulkView />
        ) : active === "projects" ? (
          <ProjectsView />
        ) : active === "ai" ? (
          <AiView />
        ) : active === "settings" ? (
          <SettingsView />
        ) : active === "git" ? (
          <GitView />
        ) : active === "backups" ? (
          <BackupsView />
        ) : active === "terminal" || active === "sftp" ? null : (
          <div className="flex h-full items-center justify-center p-10">
            <div className="max-w-sm text-center">
              <current.icon size={30} strokeWidth={1.5} className="mx-auto mb-5 text-muted" />
              <h1 className="mb-2 text-lg font-medium">{current.label}</h1>
              <p className="text-muted">{t("Этот раздел появится на следующих шагах.")}</p>
            </div>
          </div>
        )}
        </ErrorBoundary>
      </main>
      </div>
      <Palette />
      <LockScreen />
      <TooltipHost />
    </div>
  );
}

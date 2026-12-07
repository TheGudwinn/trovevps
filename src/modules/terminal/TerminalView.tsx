import { useEffect, useState } from "react";
import { Orb } from "../../components/Orb";
import { useQuery } from "@tanstack/react-query";
import { Plus, X, ShieldCheck, ShieldOff, Columns2 } from "lucide-react";
import { serversApi, type Server } from "../../api/servers";
import { Button, Modal, Textarea } from "../../components/ui";
import { isProd } from "../../lib/prod";
import { useTermSettings } from "../../store/termSettings";
import { useTerms } from "../../store/terminals";
import { useUi } from "../../store/ui";
import { Snippets } from "./Snippets";
import { TerminalTab } from "./TerminalTab";
import { t } from "../../i18n";

export function TerminalView({ visible }: { visible: boolean }) {
  const { tabs, activeId, splitId, add, close, setActive, splitActive, unsplit } = useTerms();
  const setModule = useUi((s) => s.setActive);
  const servers = useQuery({ queryKey: ["servers"], queryFn: serversApi.list });
  const [picking, setPicking] = useState(false);
  const [tmux, setTmux] = useState(false);
  const [guardOpen, setGuardOpen] = useState(false);
  const { settings, save } = useTermSettings();
  const [extraText, setExtraText] = useState("");

  // Ctrl+T: новая вкладка, Ctrl+W: закрыть текущую. Работают только в разделе «Терминал».
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.shiftKey || e.altKey) return;
      if (e.key === "t") {
        e.preventDefault();
        setPicking(true);
      } else if (e.key === "w" && activeId) {
        e.preventDefault();
        close(activeId);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, activeId, close]);

  const active = tabs.find((t) => t.id === activeId);

  function open(s: Server) {
    add({ serverId: s.id, title: s.name, color: s.color, tmux });
    setPicking(false);
  }

  return (
    <div className="flex h-full flex-col" hidden={!visible}>
      <div className="flex items-center gap-2 px-5 pb-3 pt-5">
        {tabs.map((tb) => (
          <div
            key={tb.id}
            role="tab"
            aria-selected={tb.id === activeId}
            onClick={() => setActive(tb.id)}
            onAuxClick={(e) => e.button === 1 && close(tb.id)}
            className={`group flex max-w-52 cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-sm transition-colors duration-200 hover:text-fg aria-selected:bg-fg aria-selected:text-bg ${tb.id === splitId ? "bg-raised text-fg" : "bg-panel text-muted"}`}
          >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: tb.color ?? "var(--color-muted)" }} />
            <span className="truncate">{tb.title}</span>
            {isProd(servers.data?.find((x) => x.id === tb.serverId)) && <span className="rounded-full bg-[#e5484d] px-1.5 text-[10px] font-semibold uppercase leading-4 text-white">prod</span>}
            <button
              onClick={(e) => {
                e.stopPropagation();
                close(tb.id);
              }}
              aria-label={t("Закрыть {0}", tb.title)}
              className="rounded-full p-0.5 opacity-0 hover:bg-black/15 group-hover:opacity-100 group-aria-selected:opacity-100"
            >
              <X size={13} />
            </button>
          </div>
        ))}
        <button onClick={() => setPicking(true)} aria-label={t("Новый терминал (Ctrl+T)")} title={t("Новый терминал (Ctrl+T)")} className="rounded-full bg-panel p-2.5 text-muted transition-colors hover:bg-fg hover:text-bg">
          <Plus size={16} />
        </button>
        <span className="flex-1" />
        {active && (
          <button
            onClick={() => (splitId ? unsplit() : splitActive())}
            aria-pressed={!!splitId}
            title={splitId ? t("Убрать разделение экрана") : t("Разделить экран: вторая сессия на этот же сервер рядом")}
            className="flex items-center gap-2 rounded-full bg-panel px-4 py-2 text-sm text-muted transition-colors hover:bg-fg hover:text-bg aria-pressed:bg-fg aria-pressed:text-bg"
          >
            <Columns2 size={15} />
            {splitId ? t("Объединить") : t("Разделить")}
          </button>
        )}
        <button
          onClick={() => {
            setExtraText(settings.extra.join("\n"));
            setGuardOpen(true);
          }}
          title={t("Защита от опасных команд")}
          className="flex items-center gap-2 rounded-full bg-panel px-4 py-2 text-sm text-muted transition-colors hover:bg-fg hover:text-bg"
        >
          {settings.guard ? <ShieldCheck size={15} /> : <ShieldOff size={15} />}
          
          {t("Защита")}
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="relative mx-5 mb-5 flex min-w-0 flex-1 gap-3 overflow-hidden rounded-[30px] bg-panel p-3">
          {tabs.map((tb) => (
            <TerminalTab key={tb.id} tab={tb} active={tb.id === activeId && visible} shown={(tb.id === activeId || tb.id === splitId) && visible} split={!!splitId} onFocus={tb.id === splitId ? () => setActive(tb.id) : undefined} />
          ))}
          {tabs.length === 0 && (
            <div className="flex h-full min-w-0 flex-1 items-center justify-center p-10">
              <div className="max-w-sm text-center">
                <div className="mx-auto mb-5 flex justify-center"><Orb size={64} state="breathing" /></div>
                <h2 className="mb-2 text-lg font-medium">{t("Нет открытых терминалов")}</h2>
                <p className="mb-6 text-muted">{t("Выберите сервер, чтобы открыть сессию. Ctrl+T откроет новую вкладку.")}</p>
                {servers.data?.length === 0 ? (
                  <Button variant="primary" onClick={() => setModule("servers")}>
                    
                    {t("Сначала добавьте сервер")}
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => setPicking(true)}>
                    <Plus size={16} />  {t("Открыть терминал")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
        {active && <Snippets serverId={active.serverId} tabId={active.id} />}
      </div>

      {guardOpen && (
        <Modal
          title={t("Защита терминала")}
          width="max-w-lg"
          onClose={() => setGuardOpen(false)}
          footer={
            <>
              <Button onClick={() => setGuardOpen(false)}>{t("Отмена")}</Button>
              <Button
                variant="primary"
                onClick={() => {
                  save({ ...settings, extra: extraText.split("\n").map((x) => x.trim()).filter(Boolean) });
                  setGuardOpen(false);
                }}
              >
                
                {t("Сохранить")}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4 text-sm">
            <label className="flex items-start gap-3">
              <input type="checkbox" className="mt-0.5" checked={settings.guard} onChange={(e) => save({ ...settings, guard: e.target.checked })} />
              <span>
                
                {t("Спрашивать перед опасными командами")}
                <span className="block text-xs text-muted">{t("rm -r, сброс файрвола, правка sshd_config, форматирование диска, перезагрузка и подобные. Проверяется то, что вы набрали и нажали Enter; команды из истории (стрелка вверх) приложение не видит.")}</span>
              </span>
            </label>
            <label className="flex items-start gap-3">
              <input type="checkbox" className="mt-0.5" checked={settings.autoReconnect} onChange={(e) => save({ ...settings, autoReconnect: e.target.checked })} />
              <span>
                
                {t("Переподключаться после обрыва")}
                <span className="block text-xs text-muted">{t("До 5 попыток с нарастающей паузой. Запущенные команды при обрыве прервутся, для них включайте tmux.")}</span>
              </span>
            </label>
            <div>
              <div className="mb-1.5 text-xs font-medium text-muted">{t("Свои слова для предупреждения (по одному в строке)")}</div>
              <Textarea rows={3} value={extraText} onChange={(e) => setExtraText(e.target.value)} placeholder={"my-prod-db\ndocker compose down"} />
            </div>
          </div>
        </Modal>
      )}

      {picking && (
        <Modal title={t("Открыть терминал")} width="max-w-md" onClose={() => setPicking(false)}>
          <ul className="flex flex-col gap-1">
            {servers.data?.map((s) => (
              <li key={s.id}>
                <button onClick={() => open(s)} className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-left hover:bg-raised">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color ?? "var(--color-muted)" }} />
                  <span className="flex-1 truncate">{s.name}</span>
                  <span className="font-mono text-xs text-muted">{s.host}</span>
                </button>
              </li>
            ))}
            {servers.data?.length === 0 && <li className="px-3 py-2 text-muted">{t("Серверов нет. Добавьте их в разделе «Серверы».")}</li>}
          </ul>
          <label className="mt-4 flex items-start gap-2 text-sm text-muted">
            <input type="checkbox" className="mt-0.5" checked={tmux} onChange={(e) => setTmux(e.target.checked)} />
            <span>{t("Сохранять сессию через tmux: команды продолжат работать, если соединение оборвётся (нужен установленный tmux).")}</span>
          </label>
        </Modal>
      )}
    </div>
  );
}

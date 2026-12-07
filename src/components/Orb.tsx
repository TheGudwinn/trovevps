import { ThinkingOrb } from "thinking-orbs";
import { t } from "../i18n";
import { useTheme } from "../store/theme";

export type OrbState = "working" | "searching" | "solving" | "listening" | "connecting" | "weaving" | "composing" | "breathing" | "shaping";

/** Точечный 3D-шар (пакет thinking-orbs). Крупный 64 px или малый 20 px, цвет всегда светлый на тёмном. */
export function Orb({ size = 64, busy = false, state = "breathing", theme }: { size?: number; busy?: boolean; state?: OrbState; theme?: "dark" | "light" }) {
  const light = useTheme((s) => s.light);
  theme ??= light ? "light" : "dark";
  return <ThinkingOrb state={busy ? "working" : state} size={size > 32 ? 64 : 20} theme={theme} />;
}

/** Индикатор загрузки: малый шар и подпись с бегущими точками. */
export function Loader({ text = t("Загружаю"), state = "working" }: { text?: string; state?: OrbState }) {
  const light = useTheme((s) => s.light);
  return (
    <span className="loader" role="status">
      <ThinkingOrb state={state} size={20} theme={light ? "light" : "dark"} />
      <span>
        {text}
        <span className="loader-dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span>
      </span>
    </span>
  );
}

/** Загрузка по центру блока: крупный шар и подпись с бегущими точками. */
export function Loading({ text = t("Загружаю"), state = "working", compact = false }: { text?: string; state?: OrbState; compact?: boolean }) {
  const light = useTheme((s) => s.light);
  return (
    <div role="status" className={`flex w-full flex-1 flex-col items-center justify-center gap-4 text-muted ${compact ? "min-h-40 py-6" : "min-h-[50vh]"}`}>
      <ThinkingOrb state={state} size={64} theme={light ? "light" : "dark"} />
      <span className="text-sm">
        {text}
        <span className="loader-dots" aria-hidden="true"><span>.</span><span>.</span><span>.</span></span>
      </span>
    </div>
  );
}

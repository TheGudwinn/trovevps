import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import clsx from "clsx";
import { Check, ChevronDown, X } from "lucide-react";
import { Orb } from "./Orb";
import { t } from "../i18n";

type Variant = "primary" | "ghost" | "danger";

export function Button({
  variant = "ghost",
  className,
  busy,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button
      {...props}
      disabled={props.disabled || busy}
      aria-busy={busy || undefined}
      className={clsx(
        "btn-pill inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-fg text-bg hover:bg-fg/85",
        variant === "ghost" && "bg-raised text-fg hover:bg-line",
        variant === "danger" && "bg-danger/15 text-danger hover:bg-danger/25",
        className,
      )}
    >
      {busy && <Orb size={20} state="working" theme={variant === "primary" ? "light" : "dark"} />}
      {children}
    </button>
  );
}

/** Заглушка на время загрузки: мягко мерцает, держит место и не даёт странице прыгать. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx("skel rounded-[22px]", className)} aria-hidden="true" />;
}

const fieldCls = "field w-full rounded-[20px] px-4 py-2.5 text-sm text-fg placeholder:text-muted/70 focus:outline-none";

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement> & { ref?: React.Ref<HTMLInputElement> }) {
  return <input {...props} className={clsx(fieldCls, props.className)} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={clsx(fieldCls, "font-mono text-xs", props.className)} />;
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = "max-w-lg",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    ref.current?.querySelector<HTMLElement>("input,textarea,select,button")?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="modal-back fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-md"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={clsx("modal-card flex max-h-full w-full flex-col rounded-[40px] bg-panel p-3 shadow-[0_0_0_1px_rgb(255_255_255/0.06),0_40px_100px_rgb(0_0_0/0.65)]", width)}
      >
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <h2 className="text-base font-semibold">{title}</h2>
          <button onClick={onClose} aria-label={t("Закрыть")} className="rounded-full bg-raised p-2 text-muted transition-colors hover:bg-fg hover:text-bg">
            <X size={16} />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 px-5 pb-4 pt-2">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------- автолейаут-блоки: одинаковые отступы и ритм на всех экранах ---------- */

/** Страница: заголовок слева, действия справа, дальше колонка блоков с одинаковым шагом. */
export function Page({
  title,
  actions,
  note,
  children,
  scroll = true,
}: {
  title: string;
  actions?: ReactNode;
  note?: ReactNode;
  children?: ReactNode;
  scroll?: boolean;
}) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 px-9 pb-4 pt-8">
        <h1 className="text-[34px] font-semibold leading-none tracking-[-0.02em]">{title}</h1>
        {actions && <div className="ml-auto flex flex-wrap items-center gap-3">{actions}</div>}
      </header>
      {note && <p className="max-w-3xl shrink-0 px-9 pb-4 text-sm leading-relaxed text-muted">{note}</p>}
      <div className={clsx("flex min-h-0 flex-1 flex-col gap-4 px-9 pb-9 [&>*]:shrink-0", scroll && "overflow-y-auto")}>{children}</div>
    </div>
  );
}

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={clsx("rounded-[30px] bg-panel p-5", className)} />;
}

/** Пустое состояние по центру блока. */
export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-10">
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <span className="text-muted">{icon}</span>
        <h2 className="text-lg font-medium">{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function Chip({ tone = "neutral", className, ...props }: React.HTMLAttributes<HTMLSpanElement> & { tone?: "neutral" | "ok" | "warn" | "danger" }) {
  return (
    <span
      {...props}
      className={clsx(
        "inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs",
        tone === "neutral" && "bg-raised text-muted",
        tone === "ok" && "bg-ok/15 text-ok",
        tone === "warn" && "bg-warn/15 text-warn",
        tone === "danger" && "bg-danger/15 text-danger",
        className,
      )}
    />
  );
}

/* ---------- выпадающий список в стиле приложения ---------- */

export interface Option<T extends string> {
  value: T;
  label: string;
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  id,
  ariaLabel,
  className,
  placeholder = t("Выберите…"),
}: {
  value: T | null | undefined;
  onChange: (v: T) => void;
  options: Option<T>[];
  id?: string;
  ariaLabel?: string;
  className?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value);

  const place = useCallback(() => {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const need = Math.min(options.length * 40 + 16, 320);
    const up = window.innerHeight - r.bottom < need + 16 && r.top > window.innerHeight - r.bottom;
    setPos({ left: r.left, top: up ? r.top - 8 : r.bottom + 8, width: r.width, up });
  }, [options.length]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !trigger.current?.contains(t)) setOpen(false);
    };
    const close = () => setOpen(false);
    window.addEventListener("mousedown", away);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    list.current?.querySelector<HTMLElement>('[aria-selected="true"], [role="option"]')?.focus();
    return () => {
      window.removeEventListener("mousedown", away);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  function pick(v: T) {
    onChange(v);
    setOpen(false);
    trigger.current?.focus();
  }

  function onListKey(e: React.KeyboardEvent) {
    const items = [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      items[Math.min(i + 1, items.length - 1)]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[Math.max(i - 1, 0)]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <>
      <button
        ref={trigger}
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={clsx("field flex h-11 min-w-0 items-center justify-between gap-3 rounded-full px-5 text-left text-sm focus:outline-none", className)}
      >
        <span className={clsx("truncate", !current && "text-muted/70")}>{current?.label ?? placeholder}</span>
        <ChevronDown size={16} className={clsx("shrink-0 text-muted transition-transform duration-300 [transition-timing-function:var(--ease-spring)]", open && "rotate-180")} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={list}
            role="listbox"
            onKeyDown={onListKey}
            style={{ left: pos.left, top: pos.top, minWidth: pos.width, transform: pos.up ? "translateY(-100%)" : undefined, transformOrigin: pos.up ? "bottom" : "top" }}
            className="select-pop fixed z-[60] flex max-h-80 flex-col gap-0.5 overflow-y-auto rounded-[26px] bg-ink-2 p-2 shadow-[0_0_0_1px_rgb(255_255_255/0.07),0_24px_60px_rgb(0_0_0/0.6)]"
          >
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={o.value === value}
                onClick={() => pick(o.value)}
                className="flex h-10 items-center justify-between gap-6 whitespace-nowrap rounded-full px-4 text-left text-sm text-muted transition-colors duration-150 hover:bg-fg/[0.08] hover:text-fg focus:bg-fg/[0.08] focus:text-fg focus:outline-none aria-selected:text-fg"
              >
                {o.label}
                {o.value === value && <Check size={15} />}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

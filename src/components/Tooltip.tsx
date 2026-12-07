import { useEffect, useRef, useState } from "react";

interface Tip {
  text: string;
  x: number;
  y: number;
  below: boolean;
}

/** Свои подсказки вместо системных: берёт текст из атрибутов title и data-tip по всему приложению. */
export function TooltipHost() {
  const [tip, setTip] = useState<Tip | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);

  useEffect(() => {
    let timer: number | undefined;
    let current: Element | null = null;
    const hide = () => {
      window.clearTimeout(timer);
      current = null;
      setTip(null);
    };
    const show = (el: HTMLElement) => {
      const text = el.getAttribute("data-tip");
      if (!text) return;
      const r = el.getBoundingClientRect();
      const below = r.top < 60;
      setShift(0);
      setTip({ text, x: r.left + r.width / 2, y: below ? r.bottom + 10 : r.top - 10, below });
    };
    const over = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.("[title],[data-tip]") as HTMLElement | null;
      if (!el || el === current) return;
      const title = el.getAttribute("title");
      if (title) {
        el.setAttribute("data-tip", title);
        el.removeAttribute("title");
        if (!el.hasAttribute("aria-label") && !el.textContent?.trim()) el.setAttribute("aria-label", title);
      }
      hide();
      current = el;
      timer = window.setTimeout(() => show(el), 350);
    };
    const out = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.("[data-tip]");
      if (el && el === current) hide();
    };
    document.addEventListener("mouseover", over);
    document.addEventListener("focusin", over);
    document.addEventListener("mouseout", out);
    document.addEventListener("focusout", out);
    document.addEventListener("mousedown", hide);
    document.addEventListener("keydown", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      hide();
      document.removeEventListener("mouseover", over);
      document.removeEventListener("focusin", over);
      document.removeEventListener("mouseout", out);
      document.removeEventListener("focusout", out);
      document.removeEventListener("mousedown", hide);
      document.removeEventListener("keydown", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);

  // не даём подсказке вылезти за края окна
  useEffect(() => {
    if (!tip || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const pad = 8;
    if (r.left < pad) setShift(pad - r.left);
    else if (r.right > window.innerWidth - pad) setShift(window.innerWidth - pad - r.right);
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={box}
      role="tooltip"
      className={`tip ${tip.below ? "tip-below" : ""}`}
      style={{ left: tip.x, top: tip.y, marginLeft: shift }}
    >
      {tip.text}
    </div>
  );
}

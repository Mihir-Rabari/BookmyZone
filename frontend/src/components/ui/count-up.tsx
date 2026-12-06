"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

const NUM = /\d[\d,]*(?:\.\d+)?/g;
const DURATION_MS = 900;

function numbers(s: string): number[] {
  return (s.match(NUM) ?? []).map((m) => Number(m.replace(/,/g, "")));
}

/** Rewrites every number in `template` as `progress` of its way from `from` to its own value, keeping decimals and grouping. */
function render(template: string, from: number[], progress: number): string {
  let i = 0;
  return template.replace(NUM, (match) => {
    const target = Number(match.replace(/,/g, ""));
    const start = from[i++] ?? 0;
    const decimals = match.includes(".") ? match.length - match.indexOf(".") - 1 : 0;
    const v = start + (target - start) * progress;
    const text = v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    return match.includes(",") || target >= 1000 ? text : text.replace(/,/g, "");
  });
}

/**
 * Animates the numbers inside a formatted value ("₹12,500.00", "45%", "2h 30m", 12) up from zero,
 * and from the previous value when it changes. Non-numeric values render untouched. The server and
 * first render always carry the final text; reduced-motion users and test environments keep it.
 */
export function CountUp({ value }: { value: ReactNode }) {
  const final = typeof value === "string" || typeof value === "number" ? String(value) : null;
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef<number[]>([]);

  useLayoutEffect(() => {
    const node = el.current;
    if (final === null || !node) return;
    const to = numbers(final);
    const skip =
      to.length === 0 ||
      /jsdom/i.test(navigator.userAgent) ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (skip) {
      shown.current = to;
      return;
    }
    const from = to.map((_, i) => shown.current[i] ?? 0);
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / DURATION_MS);
      const eased = 1 - Math.pow(1 - p, 4);
      shown.current = to.map((t, i) => from[i] + (t - from[i]) * eased);
      node.textContent = p < 1 ? render(final, from, eased) : final;
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    node.textContent = render(final, from, 0);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [final]);

  if (final === null) return <>{value}</>;
  // Keyed so a changed value mounts a fresh text node: the animation owns the old one's content.
  return (
    <span key={final} ref={el} className="tabular-nums" aria-label={final} suppressHydrationWarning>
      {final}
    </span>
  );
}

import { Check, ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Bottom sheet on phones, centred dialog on larger screens. Animates in and out; closes on Escape, backdrop click or the close button. */
export function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  // Runs on `open` only: `mounted` is read to decide whether an exit animation is needed, and must not restart it.
  useEffect(() => {
    if (open) { setMounted(true); setClosing(false); return; }
    if (mounted) { setClosing(true); const t = setTimeout(() => { setMounted(false); setClosing(false); }, 200); return () => clearTimeout(t); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; prev?.focus?.(); };
  }, [open, onClose]);
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="presentation">
      <div className={`absolute inset-0 bg-slate-950/45 backdrop-blur-[3px] ${closing ? 'backdrop-out' : 'backdrop-in'}`} onClick={onClose} />
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
        className={`relative w-full max-w-[430px] rounded-t-[28px] bg-white pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-20px_60px_-20px_rgb(15_23_42/.35)] outline-none sm:max-w-[400px] sm:rounded-3xl sm:pb-4 sm:shadow-2xl ${closing ? 'sheet-out' : 'sheet-in'}`}>
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />
        <div className="flex items-center justify-between px-5 pb-1 pt-3">
          <h2 className="text-[16px] font-semibold tracking-[-0.02em]">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="press flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export interface Option<T extends string | number> { value: T; label: string; hint?: string }

interface SelectProps<T extends string | number> {
  value: T;
  onChange: (v: T) => void;
  options: Option<T>[];
  title: string;
  placeholder?: string;
  /** 'field' is a full-width input; 'bare' is a compact inline value for use inside a labelled tile. */
  variant?: 'field' | 'bare';
}

export function Select<T extends string | number>({ value, onChange, options, title, placeholder = 'Select', variant = 'field' }: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const current = options.find((o) => o.value === value);
  const cls = variant === 'field'
    ? 'press flex h-12 w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 text-left text-[15px] font-medium hover:border-slate-300 focus-visible:border-brand'
    : 'flex w-full items-center justify-between gap-1 text-left text-[13px] font-semibold';
  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls={id} onClick={() => setOpen(true)} className={cls}>
        <span className={`truncate ${current ? '' : 'text-slate-400'}`}>{current?.label ?? placeholder}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>
      <Sheet open={open} title={title} onClose={() => setOpen(false)}>
        <ul id={id} role="listbox" className="max-h-[55dvh] overflow-y-auto px-2 py-2">
          {options.map((o) => {
            const selected = o.value === value;
            return (
              <li key={String(o.value)} role="option" aria-selected={selected}>
                <button type="button" onClick={() => { onChange(o.value); setOpen(false); }}
                  className={`press flex w-full items-center justify-between rounded-xl px-3 py-3 text-left text-[15px] ${selected ? 'bg-brand-soft font-semibold text-brand-dark' : 'hover:bg-slate-50'}`}>
                  <span>{o.label}{o.hint && <span className="ml-2 text-xs font-normal text-slate-400">{o.hint}</span>}</span>
                  {selected && <Check className="h-4 w-4" />}
                </button>
              </li>
            );
          })}
        </ul>
      </Sheet>
    </>
  );
}

// ------------------------------------------------------------------ date picker

const pad = (n: number) => String(n).padStart(2, '0');
const toIso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return { y: y!, m: m! - 1, d: d! }; };
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function formatPickedDate(iso: string): string {
  const { y, m, d } = parse(iso);
  return new Date(y, m, d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

interface DateProps {
  value: string;
  onChange: (iso: string) => void;
  /** Earliest selectable day (YYYY-MM-DD). */
  min?: string;
  /** Latest selectable day (YYYY-MM-DD). */
  max?: string;
  variant?: 'field' | 'bare';
}

export function DatePicker({ value, onChange, min, max, variant = 'field' }: DateProps) {
  const [open, setOpen] = useState(false);
  const sel = parse(value);
  const [view, setView] = useState({ y: sel.y, m: sel.m });
  useEffect(() => { if (open) setView({ y: sel.y, m: sel.m }); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = new Date();
  const today = toIso(now.getFullYear(), now.getMonth(), now.getDate());

  const first = new Date(view.y, view.m, 1);
  const offset = (first.getDay() + 6) % 7; // Monday first
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const cells = [...Array<null>(offset).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const disabled = (iso: string) => Boolean((min && iso < min) || (max && iso > max));
  const prevDisabled = min ? toIso(view.y, view.m, 1) <= min.slice(0, 8) + '01' : false;
  const nextDisabled = max ? toIso(view.y, view.m + 1, 1) > max : false;
  const shift = (delta: number) => setView((v) => { const d = new Date(v.y, v.m + delta, 1); return { y: d.getFullYear(), m: d.getMonth() }; });

  const cls = variant === 'field'
    ? 'press flex h-12 w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 text-left text-[15px] font-medium hover:border-slate-300 focus-visible:border-brand'
    : 'flex w-full items-center justify-between gap-1 text-left text-[13px] font-semibold';

  return (
    <>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className={cls}>
        <span className="truncate">{value === today ? 'Today' : formatPickedDate(value)}</span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>
      <Sheet open={open} title="Choose a date" onClose={() => setOpen(false)}>
        <div className="px-4 pb-2 pt-1">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" aria-label="Previous month" disabled={prevDisabled} onClick={() => shift(-1)} className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ChevronLeft className="h-4 w-4" /></button>
            <span className="text-sm font-semibold">{first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</span>
            <button type="button" aria-label="Next month" disabled={nextDisabled} onClick={() => shift(1)} className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button>
          </div>
          <div className="grid grid-cols-7 text-center text-[11px] font-medium uppercase tracking-wide text-slate-400">{WEEK.map((w) => <span key={w} className="py-1">{w}</span>)}</div>
          <div className="grid grid-cols-7 gap-y-1">
            {cells.map((d, i) => {
              if (d === null) return <span key={`b${i}`} />;
              const iso = toIso(view.y, view.m, d);
              const isSel = iso === value;
              const off = disabled(iso);
              return (
                <button key={iso} type="button" disabled={off} onClick={() => { onChange(iso); setOpen(false); }} aria-label={iso} aria-pressed={isSel}
                  className={`press mx-auto flex h-10 w-10 items-center justify-center rounded-full text-sm tnum ${isSel ? 'bg-brand font-semibold text-white shadow-[var(--shadow-brand)]' : off ? 'text-slate-300' : iso === today ? 'font-semibold text-brand ring-1 ring-brand/40 hover:bg-brand-soft' : 'hover:bg-slate-100'}`}>
                  {d}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex justify-end">
            <button type="button" disabled={disabled(today)} onClick={() => { onChange(today); setOpen(false); }} className="rounded-full px-3 py-1.5 text-sm font-semibold text-brand hover:bg-brand-soft disabled:opacity-30">Today</button>
          </div>
        </div>
      </Sheet>
    </>
  );
}

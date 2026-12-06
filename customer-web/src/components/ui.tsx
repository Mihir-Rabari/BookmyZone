import { Loader2 } from 'lucide-react';
import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';

export const Logo = ({ size = 'text-2xl', light = false }: { size?: string; light?: boolean }) => (
  <span className={`${size} font-semibold tracking-[-0.04em]`}>
    <span className={light ? 'text-white' : 'text-ink'}>BookMy</span><span className="text-brand">Zone</span>
  </span>
);

export function Button({ variant = 'primary', loading, className = '', children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger'; loading?: boolean }) {
  const v = variant === 'primary'
    ? 'bg-gradient-to-b from-[#12d675] to-brand text-white shadow-[var(--shadow-brand)] hover:brightness-105'
    : variant === 'danger' ? 'bg-red-50 text-red-600 hover:bg-red-100' : 'bg-white text-ink border border-slate-200 hover:border-slate-300 hover:bg-slate-50';
  return (
    <button {...p} disabled={p.disabled || loading} className={`press flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-[15px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none ${v} ${className}`}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}{children}
    </button>
  );
}

export const Card = ({ children, className = '', style }: { children: ReactNode; className?: string; style?: CSSProperties }) => (
  <div style={style} className={`rounded-2xl border border-slate-200/70 bg-white p-4 shadow-[var(--shadow-soft)] ${className}`}>{children}</div>
);

/** Shimmering placeholder block. */
export const Skeleton = ({ className = '' }: { className?: string }) => <div className={`skeleton ${className}`} />;

export const Spinner = () => (
  <div className="space-y-3 py-4" role="status" aria-label="Loading">
    <Skeleton className="h-24 w-full" /><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" />
  </div>
);

export const CardSkeletons = ({ count = 3, className = 'h-20' }: { count?: number; className?: string }) => (
  <div className="space-y-3" role="status" aria-label="Loading">{Array.from({ length: count }, (_, i) => <Skeleton key={i} className={`${className} w-full`} />)}</div>
);

export const ErrorNote = ({ message }: { message: string | null }) =>
  message ? <p role="alert" className="enter rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-sm font-medium text-red-600">{message}</p> : null;

export const Empty = ({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string }) => (
  <div className="enter flex flex-col items-center gap-2 py-14 text-center">
    <div className="mb-1 flex h-16 w-16 animate-[float_4s_ease-in-out_infinite] items-center justify-center rounded-2xl bg-white text-slate-300 shadow-[var(--shadow-soft)] [&>svg]:h-8 [&>svg]:w-8">{icon}</div>
    <p className="font-semibold text-slate-700">{title}</p>{hint && <p className="max-w-[260px] text-sm text-slate-400">{hint}</p>}
  </div>
);

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block"><span className="eyebrow mb-1.5 block">{label}</span>{children}</label>
);
export const inputCls = 'h-12 w-full rounded-xl border border-slate-200 bg-white px-4 text-[15px] font-medium transition hover:border-slate-300 placeholder:text-slate-300';

export const Badge = ({ tone = 'green', children }: { tone?: 'green' | 'amber' | 'slate' | 'red'; children: ReactNode }) => {
  const t = {
    green: 'bg-brand-soft text-brand-dark', amber: 'bg-amber-50 text-amber-700', slate: 'bg-slate-100 text-slate-600', red: 'bg-red-50 text-red-600',
  }[tone];
  const dot = { green: 'bg-brand', amber: 'bg-amber-500', slate: 'bg-slate-400', red: 'bg-red-500' }[tone];
  return <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${t}`}><i className={`h-1.5 w-1.5 rounded-full ${dot}`} />{children}</span>;
};

export const PageHeader = ({ title, back, right }: { title: string; back?: ReactNode; right?: ReactNode }) => (
  <div className="flex items-center gap-3 px-5 pb-4 pt-6">{back}<h1 className="flex-1 text-[22px] font-semibold leading-tight tracking-[-0.03em]">{title}</h1>{right}</div>
);

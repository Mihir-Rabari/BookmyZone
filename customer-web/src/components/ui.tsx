import { Loader2 } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export const Logo = ({ size = 'text-2xl' }: { size?: string }) => (
  <span className={`${size} font-extrabold tracking-tight`}>
    <span className="text-ink">BookMy</span><span className="text-brand">Zone</span>
  </span>
);

export function Button({ variant = 'primary', loading, className = '', children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger'; loading?: boolean }) {
  const v = variant === 'primary' ? 'bg-brand text-white shadow-[0_6px_16px_-6px_rgb(0_210_106/.7)] active:bg-brand-dark' : variant === 'danger' ? 'bg-red-50 text-red-600' : 'bg-white text-ink border border-slate-200';
  return (
    <button {...p} disabled={p.disabled || loading} className={`flex h-12 w-full items-center justify-center gap-2 rounded-2xl text-[15px] font-bold transition disabled:opacity-50 ${v} ${className}`}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}{children}
    </button>
  );
}

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm ${className}`}>{children}</div>
);

export const Spinner = () => <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-brand" /></div>;

export const ErrorNote = ({ message }: { message: string | null }) =>
  message ? <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-600">{message}</p> : null;

export const Empty = ({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string }) => (
  <div className="flex flex-col items-center gap-2 py-12 text-center text-slate-400">{icon}<p className="font-semibold text-slate-600">{title}</p>{hint && <p className="max-w-[260px] text-sm">{hint}</p>}</div>
);

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block"><span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-400">{label}</span>{children}</label>
);
export const inputCls = 'h-12 w-full rounded-2xl border border-slate-200 bg-white px-4 text-[15px] font-medium';

export const Badge = ({ tone = 'green', children }: { tone?: 'green' | 'amber' | 'slate' | 'red'; children: ReactNode }) => {
  const t = { green: 'bg-brand-soft text-brand-dark', amber: 'bg-amber-50 text-amber-700', slate: 'bg-slate-100 text-slate-600', red: 'bg-red-50 text-red-600' }[tone];
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-bold ${t}`}>{children}</span>;
};

export const PageHeader = ({ title, back, right }: { title: string; back?: ReactNode; right?: ReactNode }) => (
  <div className="flex items-center gap-3 px-5 pb-3 pt-5">{back}<h1 className="flex-1 text-xl font-extrabold">{title}</h1>{right}</div>
);

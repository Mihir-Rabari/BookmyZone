import { Calendar, Compass, Home, LogOut, User } from 'lucide-react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Logo } from './ui';
import { VenuePicker } from './VenuePicker';

const tabs = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/explore', label: 'Explore', icon: Compass },
  { to: '/bookings', label: 'Bookings', icon: Calendar },
  { to: '/profile', label: 'Profile', icon: User },
];

/**
 * Focused pages (login, booking wizard, booking detail): a phone-sized frame on small screens,
 * a centred card on desktop.
 */
export function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-[#f6f8fa] sm:my-4 sm:min-h-[calc(100dvh-2rem)] sm:overflow-hidden sm:rounded-[32px] sm:shadow-[0_30px_80px_-30px_rgb(15_23_42/.35),0_0_0_1px_rgb(15_23_42/.04)] lg:my-8 lg:max-w-[560px] lg:min-h-[calc(100dvh-4rem)]">
      <div key={useLocation().pathname} className="page-enter flex flex-1 flex-col">{children}</div>
    </div>
  );
}

const activeIndex = (path: string) => {
  const i = tabs.findIndex((t) => (t.end ? path === t.to : path.startsWith(t.to)));
  return i < 0 ? 0 : i;
};

/** Main app: bottom tab bar on phones, top navigation bar and a wide content area on desktop. */
export function TabLayout() {
  const { pathname } = useLocation();
  const { profile, signOut } = useAuth();
  const nav = useNavigate();
  const idx = activeIndex(pathname);
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-[#f6f8fa] sm:my-4 sm:min-h-[calc(100dvh-2rem)] sm:overflow-hidden sm:rounded-[32px] sm:shadow-[0_30px_80px_-30px_rgb(15_23_42/.35),0_0_0_1px_rgb(15_23_42/.04)] lg:my-0 lg:min-h-dvh lg:max-w-none lg:flex-row lg:overflow-visible lg:rounded-none lg:shadow-none lg:bg-transparent">
      {/* desktop sidebar */}
      <aside className="sticky top-0 z-30 hidden h-dvh w-[264px] shrink-0 flex-col gap-5 border-r border-slate-200/70 bg-white/80 p-5 backdrop-blur-xl lg:flex">
        <div className="px-1 pt-1"><Logo size="text-[22px]" /></div>
        <VenuePicker variant="card" />
        <nav className="relative flex flex-col gap-1" aria-label="Main">
          <span aria-hidden className="absolute left-0 top-0 h-11 w-full rounded-xl bg-brand-soft transition-transform duration-500 ease-[var(--ease-out-expo)]" style={{ transform: `translateY(${idx * 100}%)` }} />
          <span aria-hidden className="absolute left-0 top-0 h-11 w-[3px] rounded-full bg-brand transition-transform duration-500 ease-[var(--ease-out-expo)]" style={{ transform: `translateY(${idx * 100}%) scaleY(.55)` }} />
          {tabs.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => `press relative z-10 flex h-11 items-center gap-3 rounded-xl px-4 text-sm font-medium transition-colors ${isActive ? 'text-brand-dark' : 'text-slate-500 hover:text-ink'}`}>
              <Icon className="h-[18px] w-[18px]" />{label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto flex items-center gap-3 rounded-2xl border border-slate-200/70 bg-white p-2.5 shadow-[var(--shadow-soft)]">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#12d675] to-brand-dark text-xs font-semibold text-white">{(profile?.name ?? '?').split(/s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase()}</span>
          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold leading-tight">{profile?.name ?? 'Guest'}</span><span className="block truncate text-xs text-slate-400">{profile?.phone}</span></span>
          <button type="button" aria-label="Log out" title="Log out" onClick={async () => { await signOut(); nav('/login', { replace: true }); }} className="press flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-red-50 hover:text-red-500"><LogOut className="h-4 w-4" /></button>
        </div>
      </aside>
      <main className="flex-1 overflow-y-auto pb-28 lg:min-w-0 lg:overflow-visible lg:px-8 lg:pb-14"><div className="lg:mx-auto lg:w-full lg:max-w-4xl">
        <div key={pathname} className="page-enter"><Outlet /></div>
      </div></main>
      {/* phone tab bar */}
      <nav className="sticky bottom-0 z-30 mt-auto px-3 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-2 lg:hidden">
        <div className="relative grid grid-cols-4 rounded-[22px] border border-white/60 bg-white/85 p-1.5 shadow-[0_10px_30px_-10px_rgb(15_23_42/.25)] backdrop-blur-xl">
          <span aria-hidden className="absolute inset-y-1.5 left-1.5 w-[calc((100%-0.75rem)/4)] rounded-2xl bg-brand-soft transition-transform duration-500 ease-[var(--ease-out-expo)]" style={{ transform: `translateX(${idx * 100}%)` }} />
          {tabs.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => `press relative z-10 flex flex-col items-center gap-0.5 rounded-2xl py-2 text-[11px] font-medium transition-colors ${isActive ? 'text-brand-dark' : 'text-slate-400'}`}>
              {({ isActive }) => (<><Icon className={`h-5 w-5 transition-transform duration-300 ease-[var(--ease-spring)] ${isActive ? '-translate-y-px scale-110' : ''}`} strokeWidth={isActive ? 2.2 : 1.8} />{label}</>)}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}

import { Calendar, Compass, Home, User } from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';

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
    <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-[#f6f8fa] sm:my-4 sm:min-h-[calc(100dvh-2rem)] sm:overflow-hidden sm:rounded-[28px] sm:shadow-2xl lg:my-8 lg:max-w-[560px] lg:min-h-[calc(100dvh-4rem)]">{children}</div>
  );
}

/** Main app: bottom tab bar on phones, top navigation bar and a wide content area on desktop. */
export function TabLayout() {
  const link = (isActive: boolean) => `flex flex-col items-center gap-1 py-1 text-[11px] font-semibold lg:flex-row lg:gap-2 lg:rounded-full lg:px-4 lg:py-2 lg:text-sm ${isActive ? 'text-brand lg:bg-brand-soft' : 'text-slate-400 lg:hover:text-slate-700'}`;
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[430px] flex-col bg-[#f6f8fa] sm:my-4 sm:min-h-[calc(100dvh-2rem)] sm:overflow-hidden sm:rounded-[28px] sm:shadow-2xl lg:my-0 lg:min-h-dvh lg:max-w-none lg:overflow-visible lg:rounded-none lg:shadow-none">
      <header className="sticky top-0 z-20 hidden items-center justify-between border-b border-slate-200 bg-white/90 px-8 py-3 backdrop-blur lg:flex">
        <span className="text-xl font-extrabold tracking-tight">Book<span className="text-brand">My</span>Zone</span>
        <nav className="flex gap-1">
          {tabs.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => link(isActive)}><Icon className="h-4 w-4" />{label}</NavLink>
          ))}
        </nav>
      </header>
      <main className="flex-1 overflow-y-auto pb-24 lg:mx-auto lg:w-full lg:max-w-5xl lg:overflow-visible lg:px-4 lg:pb-12"><Outlet /></main>
      <nav className="sticky bottom-0 mt-auto grid grid-cols-4 border-t border-slate-200 bg-white px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 lg:hidden">
        {tabs.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => link(isActive)}><Icon className="h-5 w-5" />{label}</NavLink>
        ))}
      </nav>
    </div>
  );
}

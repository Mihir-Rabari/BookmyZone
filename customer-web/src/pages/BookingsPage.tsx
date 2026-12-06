import { CalendarX, ChevronRight, Clock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge, CardSkeletons, Empty, PageHeader } from '../components/ui';
import { api, type Booking } from '../lib/api';
import { fmtDate, fmtDuration, fmtTime, stateLabel, totalText } from '../lib/format';

const TABS = [['upcoming', 'Upcoming'], ['current', 'Current'], ['past', 'Past']] as const;
export const stateTone = (s: string) => (s === 'confirmed' || s === 'live' || s === 'completed' || s === 'released_attention' ? 'green' : s === 'pending_payment' ? 'amber' : s === 'cancelled' || s === 'expired' ? 'red' : 'slate') as 'green' | 'amber' | 'red' | 'slate';

export function BookingCard({ b }: { b: Booking }) {
  return (
    <Link to={`/bookings/${b.id}`} className="enter press lift group flex items-center gap-3 rounded-2xl border border-slate-200/70 bg-white p-4 shadow-[var(--shadow-soft)]">
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2"><p className="truncate font-semibold tracking-tight">{b.station.type}{b.game ? ` · ${b.game}` : ''}</p><Badge tone={stateTone(b.state)}>{stateLabel[b.state] ?? b.state}</Badge></div>
        <p className="mt-1 text-sm text-slate-500">{fmtDate(b.startAt, b.venue.timezone)}, {fmtTime(b.startAt, b.venue.timezone)} &middot; {fmtDuration(b.durationMinutes)}</p>
        <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-400"><Clock className="h-3 w-3" />{b.venue.name} &middot; {b.reference} &middot; {totalText(b)}</p>
      </div>
      <ChevronRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand" />
    </Link>
  );
}

export default function BookingsPage() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') ?? 'upcoming') as (typeof TABS)[number][0];
  const [items, setItems] = useState<Booking[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true); setErr(null);
    api.bookings(tab).then((r) => { if (live) { setItems(r.items); setNext(r.nextCursor); } }).catch((e: Error) => live && setErr(e.message)).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [tab]);

  const more = async () => { if (!next) return; const r = await api.bookings(tab, next); setItems((x) => [...x, ...r.items]); setNext(r.nextCursor); };

  return (
    <div>
      <PageHeader title="My bookings" />
      <div className="relative mx-5 grid grid-cols-3 rounded-2xl bg-slate-200/60 p-1">
        <span aria-hidden className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-xl bg-white shadow-[var(--shadow-soft)] transition-transform duration-500 ease-[var(--ease-out-expo)]" style={{ transform: `translateX(${Math.max(0, TABS.findIndex(([k]) => k === tab)) * 100}%)` }} />
        {TABS.map(([k, label]) => <button key={k} onClick={() => setSp({ tab: k })} className={`press relative z-10 rounded-xl py-2 text-sm font-medium transition-colors ${tab === k ? 'text-ink' : 'text-slate-500'}`}>{label}</button>)}
      </div>
      <div key={tab + String(loading)} className="stagger mt-4 space-y-3 px-5">
        {loading ? <CardSkeletons count={3} className="h-[88px]" /> : err ? <p className="text-sm text-red-600">{err}</p> : items.length === 0 ? (
          <Empty icon={<CalendarX className="h-10 w-10" />} title={`No ${tab} bookings`} hint={tab === 'upcoming' ? 'Plan a session from the Home tab.' : undefined} />
        ) : items.map((b) => <BookingCard key={b.id} b={b} />)}
        {next && !loading && <button onClick={more} className="w-full py-3 text-sm font-bold text-brand-dark">Load more</button>}
      </div>
    </div>
  );
}

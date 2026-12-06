import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type StationMapData } from '../lib/api';
import { localDateInput } from '../lib/format';
import { useAsync, useVenue } from '../lib/venue';
import { DatePicker, Select } from './Picker';
import { iconFor, kindOf, KIND_STYLE } from './category';

const pad = (n: number) => String(n).padStart(2, '0');
const STATUS = {
  free: { label: 'Free', cls: 'border-brand/40 bg-brand-soft text-brand-dark hover:-translate-y-1 hover:scale-[1.04] hover:border-brand hover:shadow-[var(--shadow-brand)] active:scale-95', dot: 'bg-brand' },
  busy: { label: 'Busy', cls: 'border-red-100 bg-red-50 text-red-400', dot: 'bg-red-400' },
  unsuitable: { label: 'Not suitable', cls: 'border-slate-200 bg-slate-50 text-slate-300', dot: 'bg-slate-300' },
  closed: { label: 'Closed', cls: 'border-slate-200 bg-slate-100 text-slate-400', dot: 'bg-slate-400' },
} as const;

/** Time options for the chosen day, every 30 minutes; today's past times are left out. */
function timeOptions(date: string) {
  const now = new Date();
  const out: { value: string; label: string }[] = [];
  for (let m = 0; m < 24 * 60; m += 30) {
    const [y, mo, d] = date.split('-').map(Number);
    const at = new Date(y!, mo! - 1, d, Math.floor(m / 60), m % 60);
    if (at.getTime() < now.getTime() - 15 * 60_000) continue;
    out.push({ value: `${pad(at.getHours())}:${pad(at.getMinutes())}`, label: at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) });
  }
  return out;
}
const nextSlot = () => { const d = new Date(Date.now() + 15 * 60_000); d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** Floor map: stations grouped into zones by type (PC, console, VR, racing wheel, ...), coloured by availability for the chosen time. */
export function StationMap() {
  const { venue } = useVenue();
  const nav = useNavigate();
  const [date, setDate] = useState(localDateInput());
  const [time, setTime] = useState(nextSlot());
  const [duration, setDuration] = useState(60);
  const times = useMemo(() => timeOptions(date), [date]);
  const at = times.some((t) => t.value === time) ? time : times[0]?.value ?? time;
  const startAt = useMemo(() => { const [y, m, d] = date.split('-').map(Number); const [h, mi] = at.split(':').map(Number); return new Date(y!, m! - 1, d, h, mi).toISOString(); }, [date, at]);
  const { data, loading, error } = useAsync<StationMapData | null>(() => (venue ? api.stationMap(venue.id, { startAt, durationMinutes: duration }) : Promise.resolve(null)), [venue?.id, startAt, duration]);

  return (
    <section className="rounded-3xl border border-slate-200/70 bg-white p-4 shadow-[var(--shadow-soft)] lg:p-6">
      <div className="mb-3 flex items-end justify-between">
        <div><h2 className="text-lg font-semibold tracking-tight">Availability map</h2><p className="text-xs text-slate-400">See which stations are free for your time</p></div>
        {data && !data.closed && <span className="rounded-full bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand-dark">{data.counts.free} of {data.counts.total} free</span>}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Pick label="Date"><DatePicker variant="bare" min={localDateInput()} value={date} onChange={setDate} /></Pick>
        <Pick label="Start"><Select variant="bare" title="Start time" value={at} onChange={setTime} options={times} placeholder="Closed today" /></Pick>
        <Pick label="Duration"><Select variant="bare" title="Duration" value={duration} onChange={setDuration} options={[30, 60, 90, 120, 180, 240].map((d) => ({ value: d, label: d < 60 ? `${d} min` : `${d / 60} hr${d === 60 ? '' : 's'}` }))} /></Pick>
      </div>

      <div className="mt-4 min-h-24">
        {loading && !data && <div className="grid grid-cols-4 gap-2">{Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton h-16" />)}</div>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        {data?.closed && <p className="rounded-2xl bg-slate-50 p-4 text-center text-sm text-slate-500">The venue is closed at this time. Try another time.</p>}
        {data && !data.closed && (
          <div className={`space-y-4 transition-opacity ${loading ? 'opacity-60' : 'opacity-100'}`}>
            <div className="relative"><div className="max-h-[19rem] space-y-4 overflow-y-auto overscroll-contain pb-6 pr-1 [scrollbar-width:thin] lg:max-h-[24rem]">{data.zones.map((z, zi) => {
              const Icon = iconFor(z.name);
              return (
                <div key={z.typeId} className="animate-[rise_.3s_ease-out_both]" style={{ animationDelay: `${zi * 60}ms` }}>
                  <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><span className={`flex h-6 w-6 items-center justify-center rounded-lg ${KIND_STYLE[kindOf(z.name)].chip}`}><Icon className="h-3.5 w-3.5" /></span>{z.name}
                    <span className="text-xs font-normal text-slate-400">{z.stations.filter((s) => s.status === 'free').length}/{z.stations.length} free</span></div>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                    {z.stations.map((s, si) => {
                      const st = STATUS[s.status];
                      const free = s.status === 'free';
                      return (
                        <button key={s.id} type="button" disabled={!free} aria-label={`${s.label}, ${st.label}`}
                          onClick={() => nav(`/book?${new URLSearchParams({ date, duration: String(duration), type: z.typeId })}`)}
                          style={{ animation: `pop .4s var(--ease-spring) ${zi * 60 + si * 25}ms both` }} className={`flex h-16 flex-col items-center justify-center gap-0.5 rounded-xl border text-center transition duration-300 ease-[var(--ease-spring)] disabled:cursor-not-allowed ${st.cls}`}>
                          <Icon className="h-4 w-4" strokeWidth={1.75} /><span className="max-w-full truncate px-1 text-[12px] font-semibold">{s.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            </div><div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-white to-transparent" /></div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
              {(['free', 'busy', 'unsuitable'] as const).map((k) => <span key={k} className="flex items-center gap-1.5"><i className={`h-2 w-2 rounded-full ${STATUS[k].dot}`} />{STATUS[k].label}</span>)}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

const Pick = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-2.5"><div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>{children}</div>
);

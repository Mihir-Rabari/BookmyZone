import { CalendarDays, Clock, Search, SlidersHorizontal, Users } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExperienceCard, iconFor } from '../components/category';
import { Spinner, Logo, Empty } from '../components/ui';
import { VenuePicker } from '../components/VenuePicker';
import { api } from '../lib/api';
import { localDateInput } from '../lib/format';
import { useAsync, useVenue } from '../lib/venue';

export default function HomePage() {
  const { venue } = useVenue();
  const nav = useNavigate();
  const [date, setDate] = useState(localDateInput());
  const [duration, setDuration] = useState(120);
  const [players, setPlayers] = useState(1);
  const [q, setQ] = useState('');
  const { data, loading } = useAsync(() => (venue ? api.catalog(venue.id) : Promise.resolve(null)), [venue?.id]);

  const types = (data?.stationTypes ?? []).filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase()) || data?.games.some((g) => g.name.toLowerCase().includes(q.toLowerCase()) && g.stationIds.some((s) => t.stations.some((x) => x.id === s))));
  const go = (typeId?: string) => nav(`/book?${new URLSearchParams({ date, duration: String(duration), players: String(players), ...(typeId ? { type: typeId } : {}) })}`);

  return (
    <div className="px-5 pt-5">
      <div className="flex items-center justify-between"><Logo /><VenuePicker /></div>
      <div className="mt-4 flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search games, stations, or caf&eacute;s" className="h-12 w-full rounded-full border border-slate-200 bg-white pl-11 pr-4 text-sm" />
        </div>
        <button aria-label="Filters" onClick={() => nav('/explore')} className="flex h-12 w-12 items-center justify-center rounded-full border border-slate-200 bg-white"><SlidersHorizontal className="h-4 w-4" /></button>
      </div>

      <section className="mt-4 rounded-3xl border border-brand/20 bg-brand-soft/60 p-4">
        <div className="mb-3 flex items-stretch gap-3"><span className="w-1 rounded-full bg-brand" />
          <div><h2 className="font-extrabold">Plan your session</h2><p className="text-xs text-slate-500">at {venue?.name ?? '...'}</p></div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Mini icon={CalendarDays} label="Date"><input type="date" min={localDateInput()} value={date} onChange={(e) => setDate(e.target.value)} className="w-full bg-transparent text-[13px] font-bold" /></Mini>
          <Mini icon={Clock} label="Duration">
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} className="w-full bg-transparent text-[13px] font-bold">
              {[60, 90, 120, 180, 240].map((d) => <option key={d} value={d}>{d / 60} {d === 60 ? 'hour' : 'hours'}</option>)}
            </select>
          </Mini>
          <Mini icon={Users} label="Players">
            <select value={players} onChange={(e) => setPlayers(Number(e.target.value))} className="w-full bg-transparent text-[13px] font-bold">
              {[1, 2, 3, 4, 5, 6, 8].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'Player' : 'Players'}</option>)}
            </select>
          </Mini>
        </div>
        <button onClick={() => go()} className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-[15px] font-bold text-white shadow-[0_8px_18px_-8px_rgb(0_210_106/.8)]"><Search className="h-4 w-4" />Find available slots</button>
      </section>

      {data && data.stationTypes.length > 0 && (
        <div className="mt-4 grid grid-cols-4 gap-2">
          {data.stationTypes.slice(0, 4).map((t) => { const Icon = iconFor(t.name); return (
            <button key={t.id} onClick={() => go(t.id)} className="flex flex-col items-center gap-2 rounded-2xl border border-slate-200 bg-white py-3 text-[12px] font-bold shadow-sm"><Icon className="h-5 w-5 text-slate-600" /><span className="max-w-full truncate px-1">{t.name}</span></button>
          ); })}
        </div>
      )}

      <div className="mb-3 mt-6 flex items-center justify-between"><h2 className="text-lg font-extrabold">Available experiences</h2><button onClick={() => nav('/explore')} className="text-sm font-bold text-brand-dark">View all &rarr;</button></div>
      {loading ? <Spinner /> : types.length === 0 ? <Empty icon={<Search />} title="Nothing found" hint="Try another search or venue." /> : (
        <div className="grid grid-cols-2 gap-3 pb-4 lg:grid-cols-3">{types.map((t, i) => <ExperienceCard key={t.id} t={t} index={i} onClick={() => go(t.id)} />)}</div>
      )}
    </div>
  );
}

function Mini({ icon: Icon, label, children }: { icon: typeof Clock; label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-2.5">
      <div className="mb-1 flex items-center gap-1 text-[10px] font-bold uppercase text-slate-400"><Icon className="h-3 w-3" />{label}</div>{children}
    </div>
  );
}

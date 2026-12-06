import { CalendarDays, Clock, Gamepad2, Search, SlidersHorizontal, Users } from 'lucide-react';
import { DatePicker, Select } from '../components/Picker';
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

  const types = (data?.stationTypes ?? []).filter((t) => !q.trim() || t.name.toLowerCase().includes(q.trim().toLowerCase()));
  const needle = q.trim().toLowerCase();
  const games = (data?.games ?? []).filter((g) => !needle || g.name.toLowerCase().includes(needle));
  const goGame = (gameId: string, stationIds: string[]) => {
    const t = data?.stationTypes.find((x) => x.stations.some((st) => stationIds.includes(st.id)));
    nav(`/book?${new URLSearchParams({ date, duration: String(duration), players: String(players), game: gameId, ...(t ? { type: t.id } : {}) })}`);
  };
  const go = (typeId?: string) => nav(`/book?${new URLSearchParams({ date, duration: String(duration), players: String(players), ...(typeId ? { type: typeId } : {}) })}`);

  return (
    <div className="px-5 pt-5">
      <div className="flex items-center justify-between lg:justify-end"><span className="lg:hidden"><Logo /></span><VenuePicker /></div>
      <div className="mt-4 flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search games, stations, or caf&eacute;s" className="h-12 w-full rounded-full border border-slate-200 bg-white pl-11 pr-4 text-sm" />
        </div>
        <button aria-label="Filters" onClick={() => nav('/explore')} className="flex h-12 w-12 items-center justify-center rounded-full border border-slate-200 bg-white"><SlidersHorizontal className="h-4 w-4" /></button>
      </div>

      <section className="mt-4 rounded-3xl border border-brand/20 bg-brand-soft/60 p-4">
        <div className="mb-3 flex items-stretch gap-3"><span className="w-1 rounded-full bg-brand" />
          <div><h2 className="font-bold">Plan your session</h2><p className="text-xs text-slate-500">at {venue?.name ?? '...'}</p></div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Mini icon={CalendarDays} label="Date"><DatePicker variant="bare" min={localDateInput()} value={date} onChange={setDate} /></Mini>
          <Mini icon={Clock} label="Duration">
            <Select variant="bare" title="Duration" value={duration} onChange={setDuration} options={[60, 90, 120, 180, 240].map((d) => ({ value: d, label: `${d / 60} ${d === 60 ? 'hour' : 'hours'}` }))} />
          </Mini>
          <Mini icon={Users} label="Players">
            <Select variant="bare" title="Players" value={players} onChange={setPlayers} options={[1, 2, 3, 4, 5, 6, 8].map((n) => ({ value: n, label: `${n} ${n === 1 ? 'Player' : 'Players'}` }))} />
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

      <div className={`mb-3 mt-6 flex items-center justify-between ${!loading && types.length === 0 && games.length > 0 ? "hidden" : ""}`}><h2 className="text-lg font-bold">Available experiences</h2><button onClick={() => nav('/explore')} className="text-sm font-bold text-brand-dark">View all &rarr;</button></div>
      {loading ? <Spinner /> : types.length === 0 ? (games.length === 0 ? <Empty icon={<Search />} title="Nothing found" hint="Try another search or venue." /> : null) : (
        <div className="grid grid-cols-2 gap-3 pb-4 lg:grid-cols-3">{types.map((t, i) => <ExperienceCard key={t.id} t={t} index={i} onClick={() => go(t.id)} />)}</div>
      )}

      {!loading && games.length > 0 && (
        <>
          <div className="mb-3 mt-2 flex items-center justify-between"><h2 className="text-lg font-bold">Games</h2><span className="text-xs text-slate-400">{games.length} {games.length === 1 ? 'game' : 'games'}</span></div>
          <div className="grid grid-cols-1 gap-2 pb-6 sm:grid-cols-2">
            {games.map((g) => {
              const where = (data?.stationTypes ?? []).filter((t) => t.stations.some((st) => g.stationIds.includes(st.id)));
              return (
                <button key={g.id} onClick={() => goGame(g.id, g.stationIds)} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:border-slate-300">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-dark"><Gamepad2 className="h-5 w-5" /></span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{g.name}</span><span className="block truncate text-xs text-slate-400">{where.map((w) => w.name).join(', ') || 'All stations'}</span></span>
                  <span className="rounded-full bg-brand px-3 py-1.5 text-xs font-semibold text-white">Book</span>
                </button>
              );
            })}
          </div>
        </>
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

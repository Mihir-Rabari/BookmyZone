import { Gamepad2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ExperienceCard } from '../components/category';
import { Card, Empty, PageHeader, Spinner } from '../components/ui';
import { StationMap } from '../components/StationMap';
import { VenuePicker } from '../components/VenuePicker';
import { api } from '../lib/api';
import { localDateInput } from '../lib/format';
import { useAsync, useVenue } from '../lib/venue';

export default function ExplorePage() {
  const { venue } = useVenue();
  const nav = useNavigate();
  const { data, loading, error } = useAsync(() => (venue ? api.catalog(venue.id) : Promise.resolve(null)), [venue?.id]);
  const book = (type?: string, game?: string) => nav(`/book?${new URLSearchParams({ date: localDateInput(), ...(type ? { type } : {}), ...(game ? { game } : {}) })}`);
  return (
    <div>
      <PageHeader title="Explore" right={<span className="min-w-0 lg:hidden"><VenuePicker /></span>} />
      <div className="space-y-6 px-5">
        <StationMap />
        {loading && <Spinner />}
        {error && <p className="text-sm text-red-600">{error}</p>}
        {data && (
          <>
            <section>
              <h2 className="mb-3 text-lg font-semibold tracking-[-0.025em]">Stations</h2>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{data.stationTypes.map((t, i) => <ExperienceCard key={t.id} t={t} index={i} onClick={() => book(t.id)} />)}</div>
            </section>
            <section>
              <h2 className="mb-3 text-lg font-semibold tracking-[-0.025em]">Games</h2>
              {data.games.length === 0 ? <Empty icon={<Gamepad2 />} title="No games listed" /> : (
                <div className="space-y-2">
                  {data.games.map((g) => {
                    const where = data.stationTypes.filter((t) => t.stations.some((s) => g.stationIds.includes(s.id)));
                    return (
                      <Card key={g.id} className="flex items-center gap-3 !p-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-soft text-brand-dark"><Gamepad2 className="h-5 w-5" /></div>
                        <div className="min-w-0 flex-1"><p className="truncate font-bold">{g.name}</p><p className="truncate text-xs text-slate-400">{where.map((w) => w.name).join(', ') || 'All stations'}</p></div>
                        <button onClick={() => book(where[0]?.id, g.id)} className="rounded-full bg-brand px-3 py-1.5 text-xs font-bold text-white">Book</button>
                      </Card>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, type Venue } from './api';

interface VenueCtx { venues: Venue[]; venue: Venue | null; setVenueId: (id: string) => void; loading: boolean }
const Ctx = createContext<VenueCtx | null>(null);
export const useVenue = () => { const c = useContext(Ctx); if (!c) throw new Error('VenueProvider missing'); return c; };
const KEY = 'bmz.customer.venue';

export function VenueProvider({ children }: { children: ReactNode }) {
  const [venues, setVenues] = useState<Venue[]>([]);
  const [id, setId] = useState<string | null>(localStorage.getItem(KEY));
  const [loading, setLoading] = useState(true);
  useEffect(() => { api.venues().then((r) => setVenues(r.items)).catch(() => undefined).finally(() => setLoading(false)); }, []);
  const venue = venues.find((v) => v.id === id) ?? venues[0] ?? null;
  const value = useMemo(() => ({ venues, venue, loading, setVenueId: (v: string) => { localStorage.setItem(KEY, v); setId(v); } }), [venues, venue, loading]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Tiny fetch hook. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true, error: null }));
    fn().then((data) => live && set({ data, error: null, loading: false })).catch((e: Error) => live && set({ data: null, error: e.message, loading: false }));
    return () => { live = false; };
    // The caller names the inputs of `fn` in `deps`; `fn` itself is a new closure on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

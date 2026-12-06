import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setUnauthorizedHandler, tokenStore, type Profile } from './api';

interface AuthCtx { profile: Profile | null; loading: boolean; signIn: (token: string, p: Profile) => void; signOut: () => Promise<void>; setProfile: (p: Profile) => void }
const Ctx = createContext<AuthCtx | null>(null);
export const useAuth = () => { const c = useContext(Ctx); if (!c) throw new Error('AuthProvider missing'); return c; };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(!!tokenStore.get());
  const clear = useCallback(() => { tokenStore.clear(); setProfile(null); }, []);
  useEffect(() => { setUnauthorizedHandler(clear); }, [clear]);
  useEffect(() => {
    if (!tokenStore.get()) return;
    api.me().then(setProfile).catch(() => undefined).finally(() => setLoading(false));
  }, []);
  const value = useMemo<AuthCtx>(() => ({
    profile, loading, setProfile,
    signIn: (t, p) => { tokenStore.set(t); setProfile(p); },
    signOut: async () => { await api.logout().catch(() => undefined); clear(); },
  }), [profile, loading, clear]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

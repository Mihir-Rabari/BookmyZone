import { Award, Crown, LogOut } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Badge, Button, Card, Empty, ErrorNote, Field, inputCls, CardSkeletons } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, hours, inr } from '../lib/format';
import { useAsync } from '../lib/venue';

type Tab = 'details' | 'loyalty' | 'memberships';

export default function ProfilePage() {
  const { profile, signOut } = useAuth();
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>('details');
  const counts = useAsync(() => api.counts(), []);
  if (!profile) return null;
  const initials = profile.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div>
      <div className="relative overflow-hidden bg-gradient-to-br from-night via-[#0a2a1a] to-[#0b4a2c] px-5 pb-10 pt-9 text-white lg:mt-6 lg:rounded-[28px]">
        <div className="grid-texture absolute inset-0 opacity-60 [mask-image:radial-gradient(circle_at_90%_0%,black,transparent_60%)]" />
        <div className="absolute -right-10 -top-10 h-44 w-44 rounded-full bg-brand/25 blur-3xl" />
        <div className="relative flex items-center gap-4">
          <div className="pop flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-[#12d675] to-brand-dark text-xl font-semibold shadow-[0_0_0_4px_rgb(255_255_255/.12)]">{initials}</div>
          <div className="min-w-0"><p className="truncate text-xl font-semibold tracking-[-0.03em]">{profile.name}</p><p className="text-sm text-white/70">{profile.phone}</p></div>
        </div>
        <div className="relative mt-6 grid grid-cols-3 gap-2 text-center">
          {(['upcoming', 'current', 'past'] as const).map((k) => (
            <Link key={k} to={`/bookings?tab=${k}`} className="press rounded-2xl border border-white/10 bg-white/10 py-3 backdrop-blur-sm transition hover:bg-white/15"><p className="tnum text-xl font-semibold">{counts.data?.[k] ?? '–'}</p><p className="text-[11px] capitalize text-white/70">{k}</p></Link>
          ))}
        </div>
      </div>
      <div className="relative z-10 mx-5 -mt-5 grid grid-cols-3 rounded-2xl bg-white p-1 shadow-[var(--shadow-lift)]">
        <span aria-hidden className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-xl bg-gradient-to-b from-[#12d675] to-brand shadow-[var(--shadow-brand)] transition-transform duration-500 ease-[var(--ease-out-expo)]" style={{ transform: `translateX(${(['details', 'loyalty', 'memberships'] as const).indexOf(tab) * 100}%)` }} />
        {([['details', 'Details'], ['loyalty', 'Loyalty'], ['memberships', 'Plans']] as const).map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`press relative z-10 rounded-xl py-2 text-sm font-medium transition-colors ${tab === k ? 'text-white' : 'text-slate-500'}`}>{l}</button>)}
      </div>
      <div key={tab} className="stagger space-y-4 p-5">
        {tab === 'details' && <Details />}
        {tab === 'loyalty' && <Loyalty />}
        {tab === 'memberships' && <Plans />}
        <Button variant="danger" onClick={async () => { await signOut(); nav('/login', { replace: true }); }}><LogOut className="h-4 w-4" />Log out</Button>
      </div>
    </div>
  );
}

function Details() {
  const { profile, setProfile } = useAuth();
  const [name, setName] = useState(profile?.name ?? '');
  const [email, setEmail] = useState(profile?.email ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setErr(null); setMsg(null); setBusy(true);
    try { setProfile(await api.updateMe({ name: name.trim(), email: email.trim() || null })); setMsg('Saved'); }
    catch (x) { setErr(x instanceof ApiError ? x.fieldErrors[0]?.message ?? x.message : 'Could not save'); }
    finally { setBusy(false); }
  };
  return (
    <Card className="space-y-3">
      <Field label="Full name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Email"><input className={inputCls} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></Field>
      <Field label="Mobile"><input className={`${inputCls} bg-slate-50 text-slate-500`} value={profile?.phone ?? ''} readOnly /></Field>
      <p className="text-xs text-slate-400">Member since {profile ? fmtDate(profile.memberSince) : ''}</p>
      <ErrorNote message={err} />{msg && <p className="text-sm font-semibold text-brand-dark">{msg}</p>}
      <Button loading={busy} onClick={save}>Save changes</Button>
    </Card>
  );
}

function Loyalty() {
  const { data, loading, error } = useAsync(() => api.loyalty(), []);
  const [open, setOpen] = useState<string | null>(null);
  const ledger = useAsync(() => (open ? api.ledger(open) : Promise.resolve(null)), [open]);
  if (loading) return <CardSkeletons count={3} className="h-24" />;
  if (error || !data) return <ErrorNote message={error} />;
  return (
    <>
      <Card className="relative flex items-center gap-4 overflow-hidden !border-0 !bg-gradient-to-br !from-[#12d675] !to-brand-dark text-white shadow-[var(--shadow-brand)]">
        <div className="grid-texture absolute inset-0 opacity-40" />
        <Award className="relative h-10 w-10" />
        <div><p className="text-xs font-semibold text-white/80">Free play available</p><p className="tnum text-3xl font-semibold tracking-[-0.03em]">{hours(data.totalAvailableMinutes)}</p></div>
      </Card>
      {data.venues.length === 0 && <Empty icon={<Award className="h-10 w-10" />} title="No rewards yet" hint="Book and complete sessions to start earning free hours." />}
      {data.venues.map((v) => (
        <Card key={v.venue.id} className="space-y-3">
          <div className="flex items-center justify-between"><p className="font-bold">{v.venue.name}</p><Badge>{hours(v.availableMinutes)} free</Badge></div>
          {v.reservedMinutes > 0 && <p className="text-xs text-slate-500">{hours(v.reservedMinutes)} reserved for upcoming bookings</p>}
          {v.pools.map((p) => (
            <div key={p.poolId} className="rounded-xl bg-slate-50 p-3">
              <div className="flex justify-between text-sm font-bold"><span>{p.poolName}</span><span>{Math.round(p.hoursThisMonth * 10) / 10} hrs this month</span></div>
              <div className="mt-1 flex justify-between text-xs text-slate-500"><span>{p.rewardsIssuedThisMonth} rewards earned</span><span>{p.freeHoursAvailable > 0 ? `${p.freeHoursAvailable} free hrs${p.expiresAt ? `, expires ${fmtDate(p.expiresAt)}` : ''}` : 'No free hours yet'}</span></div>
            </div>
          ))}
          <button onClick={() => setOpen(open === v.venue.id ? null : v.venue.id)} className="text-sm font-bold text-brand-dark">{open === v.venue.id ? 'Hide history' : 'View history'}</button>
          {open === v.venue.id && (ledger.loading ? <CardSkeletons count={2} className="h-10" /> : (ledger.data?.items.length ?? 0) === 0 ? <p className="text-sm text-slate-400">No activity yet.</p> : (
            <ul className="divide-y divide-slate-100">{ledger.data!.items.map((l) => (
              <li key={l.id} className="flex items-center justify-between py-2 text-sm"><span><span className="font-semibold capitalize">{l.kind.replace(/_/g, ' ')}</span><span className="block text-xs text-slate-400">{fmtDate(l.createdAt)}{l.reason ? ` · ${l.reason}` : ''}</span></span><b className={l.minutesDelta >= 0 ? 'text-brand-dark' : 'text-slate-600'}>{l.minutesDelta >= 0 ? '+' : ''}{l.minutesDelta} min</b></li>
            ))}</ul>
          ))}
        </Card>
      ))}
    </>
  );
}

function Plans() {
  const { data, loading, error } = useAsync(() => api.memberships(), []);
  if (loading) return <CardSkeletons count={3} className="h-24" />;
  if (error || !data) return <ErrorNote message={error} />;
  const any = data.venues.some((v) => v.memberships.length || v.plans.length);
  if (!any) return <Empty icon={<Crown className="h-10 w-10" />} title="No memberships" hint="Ask the venue about membership plans." />;
  return (
    <>
      {data.venues.map((v) => (
        <div key={v.venue.id} className="space-y-3">
          {(v.memberships.length > 0 || v.plans.length > 0) && <h3 className="font-bold">{v.venue.name}</h3>}
          {v.memberships.map((m) => (
            <Card key={m.id} className="border-brand/30">
              <div className="flex items-center justify-between"><p className="flex items-center gap-2 font-bold"><Crown className="h-4 w-4 text-brand" />{m.planName}</p><Badge tone={m.state === 'active' ? 'green' : m.state === 'expired' ? 'red' : 'amber'}>{m.state.replace('_', ' ')}</Badge></div>
              <p className="mt-1 text-xs text-slate-500">{fmtDate(m.startsAt)}{m.endsAt ? ` to ${fmtDate(m.endsAt)}` : ''}{m.expiringToday ? ' · expires today' : ''}</p>
            </Card>
          ))}
          {v.plans.map((p) => (
            <Card key={p.id}>
              <div className="flex items-center justify-between"><p className="font-bold">{p.name}</p><b>{inr(p.priceMinor, p.currency)}</b></div>
              <p className="text-xs text-slate-400">{p.validityDays ? `${p.validityDays} days` : 'No expiry'}{p.renewable ? ' · renewable' : ''}</p>
              {p.benefits.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-slate-600">{p.benefits.map((b, i) => <li key={i}>{b.name}</li>)}</ul>}
              <p className="mt-2 text-xs font-semibold text-brand-dark">Ask at the venue to join</p>
            </Card>
          ))}
        </div>
      ))}
    </>
  );
}

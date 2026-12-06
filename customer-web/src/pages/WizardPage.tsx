import { ArrowLeft, CheckCircle2, Clock, IndianRupee, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, ErrorNote, Field, inputCls, PageHeader, Spinner } from '../components/ui';
import { api, ApiError, type Booking, type Quote, type Slot } from '../lib/api';
import { fmtDate, fmtDuration, fmtTime, inr, localDateInput } from '../lib/format';
import { useAsync, useVenue } from '../lib/venue';

type Step = 'setup' | 'slots' | 'options' | 'review' | 'done';

export default function WizardPage() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const { venue, venues, setVenueId } = useVenue();
  const venueId = venue?.id ?? '';
  const info = useAsync(() => (venueId ? api.venue(venueId) : Promise.resolve(null)), [venueId]);
  const cat = useAsync(() => (venueId ? api.catalog(venueId) : Promise.resolve(null)), [venueId]);

  const [step, setStep] = useState<Step>('setup');
  const [typeId, setTypeId] = useState(sp.get('type') ?? '');
  const [date, setDate] = useState(sp.get('date') ?? localDateInput());
  const [duration, setDuration] = useState(Number(sp.get('duration')) || 60);
  const [players, setPlayers] = useState(Number(sp.get('players')) || 1);
  const [gameId, setGameId] = useState(sp.get('game') ?? '');
  const [slots, setSlots] = useState<Slot[]>([]);
  const [startAt, setStartAt] = useState('');
  const [stationId, setStationId] = useState('');
  const [accIds, setAccIds] = useState<string[]>([]);
  const [useReward, setUseReward] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const types = cat.data?.stationTypes ?? [];
  useEffect(() => { if (types.length && !types.some((t) => t.id === typeId)) setTypeId(types[0]!.id); }, [types, typeId]);
  const type = types.find((t) => t.id === typeId);
  const durations = info.data?.booking.allowedDurationsMinutes ?? [60, 90, 120, 180, 240];
  useEffect(() => { if (!durations.includes(duration)) setDuration(durations.includes(60) ? 60 : durations[0]!); }, [durations.join(','), duration]); // eslint-disable-line react-hooks/exhaustive-deps
  const games = (cat.data?.games ?? []).filter((g) => !type || g.stationIds.length === 0 || g.stationIds.some((s) => type.stations.some((x) => x.id === s)));
  const maxPlayers = type?.maxPlayers ?? 8;

  const times = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const s of slots) if (s.status === 'full') (m.get(s.startAt) ?? m.set(s.startAt, []).get(s.startAt)!).push(s.stationId);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [slots]);
  const freeStations = times.find(([t]) => t === startAt)?.[1] ?? [];
  const station = type?.stations.find((s) => s.id === stationId);

  const fail = (x: unknown) => setErr(x instanceof ApiError ? x.message : 'Something went wrong');

  const findSlots = async () => {
    setErr(null); setBusy(true);
    try {
      const from = new Date(`${date}T00:00:00`);
      const to = new Date(from.getTime() + 24 * 3600_000 - 1000);
      const r = await api.availability(venueId, { stationTypeId: typeId, players, ...(gameId ? { gameId } : {}), from: from.toISOString(), to: to.toISOString(), durationMinutes: duration });
      setSlots(r.slots); setStartAt(''); setStep('slots');
    } catch (x) { fail(x); } finally { setBusy(false); }
  };

  const pickTime = (t: string) => { setStartAt(t); setStationId(''); };
  const accessories = (cat.data?.accessories ?? []).filter((a) => (a.stationIds.length === 0 || a.stationIds.includes(stationId)) && (!gameId || (cat.data?.games.find((g) => g.id === gameId)?.accessoryIds.includes(a.id) ?? true)));
  const maxAcc = info.data?.booking.maxAccessoriesPerBooking ?? 0;

  const getQuote = async (rewards: boolean) => {
    setErr(null); setBusy(true);
    try {
      let q: Quote;
      try {
        q = await api.quote(venueId, { stationId, players, startAt, durationMinutes: duration, ...(gameId ? { gameId } : {}), ...(accIds.length ? { accessoryIds: accIds } : {}), ...(rewards ? { rewardMinutes: duration } : {}) });
      } catch (x) {
        if (rewards) { setUseReward(false); q = await api.quote(venueId, { stationId, players, startAt, durationMinutes: duration, ...(gameId ? { gameId } : {}), ...(accIds.length ? { accessoryIds: accIds } : {}) }); setErr('Not enough free hours for this session, showing the normal price.'); }
        else throw x;
      }
      setQuote(q); setStep('review');
    } catch (x) { fail(x); } finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!quote) return;
    setErr(null); setBusy(true);
    try {
      setBooking(await api.book(venueId, { quoteId: quote.quoteId, expectedQuoteTotal: quote.total })); setStep('done');
    } catch (x) { fail(x); if (x instanceof ApiError && x.status !== 0) setQuote(null); } finally { setBusy(false); }
  };

  const back = () => { setErr(null); if (step === 'setup') nav(-1); else setStep(step === 'slots' ? 'setup' : step === 'options' ? 'slots' : 'options'); };
  const tz = venue?.timezone;

  if (step === 'done' && booking) {
    return (
      <div className="flex flex-1 flex-col items-center px-6 pt-16 text-center">
        <CheckCircle2 className="h-16 w-16 text-brand" />
        <h1 className="mt-4 text-2xl font-extrabold">{booking.awaitingPayment ? 'Slot held!' : 'Booking confirmed!'}</h1>
        <p className="mt-1 text-sm text-slate-500">Reference <b className="text-ink">{booking.reference}</b></p>
        <Card className="mt-6 w-full text-left">
          <Row k="When" v={`${fmtDate(booking.startAt, tz)}, ${fmtTime(booking.startAt, tz)}`} /><Row k="Station" v={booking.station.label} /><Row k="Total" v={inr(booking.total)} />
        </Card>
        {booking.awaitingPayment && (
          <p className="mt-4 rounded-2xl bg-amber-50 p-3 text-left text-sm text-amber-800">
            <IndianRupee className="mr-1 inline h-4 w-4" />Pay <b>{inr(booking.total)}</b> by UPI at the venue and quote the reference. The venue confirms your payment and your booking is then confirmed.{booking.payBy && <> Your slot is held until {fmtDate(booking.payBy, tz)}, {fmtTime(booking.payBy, tz)}.</>}
          </p>
        )}
        <div className="mt-6 w-full space-y-2"><Button onClick={() => nav(`/bookings/${booking.id}`, { replace: true })}>View booking</Button><Link to="/" className="block text-sm font-bold text-brand-dark">Back to home</Link></div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col pb-8">
      <PageHeader title="Book a session" back={<button aria-label="Back" onClick={back} className="flex h-9 w-9 items-center justify-center rounded-full bg-white shadow-sm"><ArrowLeft className="h-4 w-4" /></button>} />
      <div className="flex-1 space-y-4 px-5">
        {(cat.loading || info.loading) && <Spinner />}

        {step === 'setup' && type && (
          <>
            {venues.length > 1 && <Field label="Venue"><select className={inputCls} value={venueId} onChange={(e) => setVenueId(e.target.value)}>{venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>}
            <Field label="Experience">
              <div className="flex flex-wrap gap-2">{types.map((t) => <button key={t.id} onClick={() => { setTypeId(t.id); setGameId(''); setPlayers((p) => Math.min(p, t.maxPlayers)); }} className={`rounded-full border px-4 py-2 text-sm font-bold ${t.id === typeId ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white'}`}>{t.name}</button>)}</div>
            </Field>
            <Field label="Date"><input type="date" className={inputCls} min={localDateInput()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Duration"><select className={inputCls} value={duration} onChange={(e) => setDuration(Number(e.target.value))}>{durations.map((d) => <option key={d} value={d}>{fmtDuration(d)}</option>)}</select></Field>
              <Field label="Players"><select className={inputCls} value={Math.min(players, maxPlayers)} onChange={(e) => setPlayers(Number(e.target.value))}>{Array.from({ length: maxPlayers }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
            </div>
            {games.length > 0 && <Field label="Game (optional)"><select className={inputCls} value={gameId} onChange={(e) => setGameId(e.target.value)}><option value="">Any / decide later</option>{games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>}
            <ErrorNote message={err} />
            <Button loading={busy} onClick={findSlots}>Find available slots</Button>
          </>
        )}

        {step === 'slots' && (
          <>
            <p className="text-sm text-slate-500">{type?.name} &middot; {fmtDate(`${date}T12:00:00`)} &middot; {fmtDuration(duration)} &middot; {players} {players === 1 ? 'player' : 'players'}</p>
            {times.length === 0 ? (
              <Card className="text-center text-sm text-slate-500"><Clock className="mx-auto mb-2 h-6 w-6 text-slate-300" />No free slots that day. Try another date or a shorter duration.</Card>
            ) : (
              <div className="grid grid-cols-3 gap-2">{times.map(([t, st]) => (
                <button key={t} onClick={() => pickTime(t)} className={`rounded-xl border py-2.5 text-sm font-bold ${t === startAt ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white'}`}>{fmtTime(t, tz)}<span className={`block text-[10px] font-semibold ${t === startAt ? 'text-white/80' : 'text-slate-400'}`}>{st.length} free</span></button>
              ))}</div>
            )}
            {startAt && (
              <Field label="Choose a station">
                <div className="flex flex-wrap gap-2">{freeStations.map((id) => { const s = type?.stations.find((x) => x.id === id); return <button key={id} onClick={() => setStationId(id)} className={`rounded-full border px-4 py-2 text-sm font-bold ${id === stationId ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white'}`}>{s?.label ?? 'Station'}</button>; })}</div>
              </Field>
            )}
            <ErrorNote message={err} />
            <Button disabled={!startAt || !stationId} loading={busy} onClick={() => (maxAcc > 0 && accessories.length > 0 ? setStep('options') : getQuote(false))}>Continue</Button>
          </>
        )}

        {step === 'options' && (
          <>
            <Field label={`Add accessories (up to ${maxAcc})`}>
              <div className="space-y-2">{accessories.map((a) => { const on = accIds.includes(a.id); return (
                <button key={a.id} onClick={() => setAccIds(on ? accIds.filter((x) => x !== a.id) : accIds.length < maxAcc ? [...accIds, a.id] : accIds)} className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left text-sm font-bold ${on ? 'border-brand bg-brand-soft' : 'border-slate-200 bg-white'}`}>{a.name}<span className="text-xs text-slate-400">{a.pricingMode === 'free' ? 'Free' : 'Extra'}</span></button>
              ); })}</div>
            </Field>
            <ErrorNote message={err} />
            <Button loading={busy} onClick={() => getQuote(false)}>See price</Button>
          </>
        )}

        {step === 'review' && quote && (
          <>
            <Card>
              <Row k="Venue" v={venue?.name ?? ''} /><Row k="Experience" v={`${type?.name} (${station?.label})`} />
              <Row k="When" v={`${fmtDate(startAt, tz)}, ${fmtTime(startAt, tz)}`} /><Row k="Duration" v={fmtDuration(duration)} /><Row k="Players" v={String(players)} />
              {gameId && <Row k="Game" v={games.find((g) => g.id === gameId)?.name ?? ''} />}
              {accIds.length > 0 && <Row k="Accessories" v={accIds.map((id) => cat.data?.accessories.find((a) => a.id === id)?.name).join(', ')} />}
              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3"><span className="font-bold">Total</span><span className="text-xl font-extrabold">{inr(quote.total)}</span></div>
            </Card>
            <label className="flex items-center gap-2 rounded-2xl bg-white p-3 text-sm font-semibold shadow-sm">
              <input type="checkbox" checked={useReward} onChange={(e) => { setUseReward(e.target.checked); void getQuote(e.target.checked); }} className="h-4 w-4 accent-[#00d26a]" />Use my free loyalty hours if available
            </label>
            <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-800"><IndianRupee className="mr-1 inline h-4 w-4" />{info.data?.payment.note ?? 'Pay by UPI at the venue.'} Your slot is held until the venue confirms payment.</p>
            <ErrorNote message={err} />
            <Button loading={busy} onClick={confirm}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Confirm booking</Button>
          </>
        )}
      </div>
    </div>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-4 py-1 text-sm"><span className="text-slate-500">{k}</span><span className="text-right font-bold">{v}</span></div>;

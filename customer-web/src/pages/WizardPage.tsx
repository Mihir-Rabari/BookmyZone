import { ArrowLeft, CheckCircle2, Clock, IndianRupee, Loader2 } from 'lucide-react';
import { DatePicker, Select } from '../components/Picker';
import { useEffect, useMemo, useRef, useState } from 'react';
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

  // Coming from Home / Explore / the map with a date already chosen: skip the setup questions.
  const skipSetup = sp.has('date');
  const [step, setStep] = useState<Step>(skipSetup ? 'slots' : 'setup');
  const [slotsLoading, setSlotsLoading] = useState(false);
  const lastKey = useRef('');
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

  const findSlots = () => { setErr(null); setStep('slots'); };

  // Slots are (re)fetched whenever the slots step is showing and a search value changes.
  useEffect(() => {
    if (step !== 'slots' || !venueId || !typeId || !type) return;
    const key = [venueId, typeId, date, duration, players, gameId].join('|');
    if (lastKey.current === key) return;
    lastKey.current = key;
    let live = true;
    setErr(null); setSlotsLoading(true); setStartAt(''); setStationId('');
    const from = new Date(`${date}T00:00:00`);
    const to = new Date(from.getTime() + 24 * 3600_000 - 1000);
    api.availability(venueId, { stationTypeId: typeId, players, ...(gameId ? { gameId } : {}), from: from.toISOString(), to: to.toISOString(), durationMinutes: duration })
      .then((r) => { if (live) setSlots(r.slots); })
      .catch((x) => { if (live) { lastKey.current = ''; fail(x); } })
      .finally(() => { if (live) setSlotsLoading(false); });
    return () => { live = false; };
  }, [step, venueId, typeId, type, date, duration, players, gameId]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const [method, setMethod] = useState<'upi' | 'cash'>('upi');
  const [utr, setUtr] = useState('');
  const zeroTotal = Number(quote?.total.amountMinor ?? 0) === 0;
  const utrOk = /^[A-Za-z0-9]{6,30}$/.test(utr.trim());
  const confirm = async () => {
    if (!quote) return;
    if (method === 'upi' && !zeroTotal && !utrOk) { setErr('Enter the 6 to 30 character UTR / transaction reference of your UPI payment.'); return; }
    setErr(null); setBusy(true);
    try {
      setBooking(await api.book(venueId, { quoteId: quote.quoteId, expectedQuoteTotal: quote.total, paymentMethod: zeroTotal ? 'cash' : method, ...(method === 'upi' && !zeroTotal ? { utr: utr.trim() } : {}) })); setStep('done');
    } catch (x) { fail(x); if (x instanceof ApiError && x.status !== 0) setQuote(null); } finally { setBusy(false); }
  };

  const back = () => { setErr(null); if (step === 'setup' || (step === 'slots' && skipSetup)) nav(-1); else setStep(step === 'slots' ? 'setup' : step === 'options' ? 'slots' : 'options'); };
  const tz = venue?.timezone;

  if (step === 'done' && booking) {
    return (
      <div className="stagger flex flex-1 flex-col items-center px-6 pt-16 text-center">
        <div className="relative flex h-24 w-24 items-center justify-center">
          <span className="absolute inset-0 rounded-full bg-brand/25" style={{ animation: 'ring 1.2s var(--ease-out-expo) .2s both' }} />
          <span className="pop absolute inset-2 rounded-full bg-gradient-to-br from-[#12d675] to-brand-dark shadow-[var(--shadow-brand)]" />
          <svg viewBox="0 0 24 24" className="relative h-10 w-10" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" strokeDasharray="24" strokeDashoffset="24" style={{ animation: 'draw .5s ease-out .35s forwards' }} /></svg>
        </div>
        <h1 className="enter mt-5 text-2xl font-semibold tracking-[-0.03em]" style={{ ['--i' as string]: 3 }}>{booking.awaitingPayment ? 'Slot held!' : 'Booking confirmed!'}</h1>
        <p className="mt-1 text-sm text-slate-500">Reference <b className="text-ink">{booking.reference}</b></p>
        <Card className="mt-6 w-full text-left">
          <Row k="When" v={`${fmtDate(booking.startAt, tz)}, ${fmtTime(booking.startAt, tz)}`} /><Row k="Station" v={booking.station.label} /><Row k="Total" v={inr(booking.total)} />
        </Card>
        {booking.awaitingPayment && (
          <p className="mt-4 rounded-2xl bg-amber-50 p-3 text-left text-sm text-amber-800">
            <IndianRupee className="mr-1 inline h-4 w-4" />We have your UTR. The venue will check the payment of <b>{inr(booking.total)}</b> and confirm your booking.{booking.payBy && <> Your slot is held until {fmtDate(booking.payBy, tz)}, {fmtTime(booking.payBy, tz)}.</>}
          </p>
        )}
        {booking.paymentDueAtVenue && <p className="mt-4 rounded-2xl bg-slate-50 p-3 text-left text-sm text-slate-600">Pay <b>{inr(booking.total)}</b> in cash at the venue when you arrive.</p>}
        <div className="mt-6 w-full space-y-2"><Button onClick={() => nav(`/bookings/${booking.id}`, { replace: true })}>View booking</Button><Link to="/" className="block text-sm font-bold text-brand-dark">Back to home</Link></div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col pb-8">
      <PageHeader title="Book a session" back={<button aria-label="Back" onClick={back} className="press flex h-9 w-9 items-center justify-center rounded-full bg-white shadow-[var(--shadow-soft)]"><ArrowLeft className="h-4 w-4" /></button>} />
      <div className="flex-1 space-y-4 px-5">
        {/* progress */}
        <div className="flex items-center gap-1.5" aria-label="Progress">
          {(['setup', 'slots', 'options', 'review'] as const).map((k, i, a) => (
            <span key={k} className="h-1 flex-1 overflow-hidden rounded-full bg-slate-200"><span className={`block h-full rounded-full bg-brand transition-transform duration-500 ease-[var(--ease-out-expo)] origin-left ${i <= a.indexOf(step as never) ? 'scale-x-100' : 'scale-x-0'}`} /></span>
          ))}
        </div>
        {(cat.loading || info.loading) && <Spinner />}

        {step === 'setup' && type && (
          <>
            {venues.length > 1 && <Field label="Venue"><Select title="Venue" value={venueId} onChange={setVenueId} options={venues.map((v) => ({ value: v.id, label: v.name }))} /></Field>}
            <Field label="Experience">
              <div className="flex flex-wrap gap-2">{types.map((t) => <button key={t.id} onClick={() => { setTypeId(t.id); setGameId(''); setPlayers((p) => Math.min(p, t.maxPlayers)); }} className={`rounded-full border px-4 py-2 text-sm font-bold ${t.id === typeId ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white'}`}>{t.name}</button>)}</div>
            </Field>
            <Field label="Date"><DatePicker min={localDateInput()} value={date} onChange={setDate} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Duration"><Select title="Duration" value={duration} onChange={setDuration} options={durations.map((d) => ({ value: d, label: fmtDuration(d) }))} /></Field>
              <Field label="Players"><Select title="Players" value={Math.min(players, maxPlayers)} onChange={setPlayers} options={Array.from({ length: maxPlayers }, (_, i) => ({ value: i + 1, label: String(i + 1) }))} /></Field>
            </div>
            {games.length > 0 && <Field label="Game (optional)"><Select title="Game" value={gameId} onChange={setGameId} options={[{ value: '', label: 'Any / decide later' }, ...games.map((g) => ({ value: g.id, label: g.name }))]} /></Field>}
            <ErrorNote message={err} />
            <Button onClick={findSlots}>Find available slots</Button>
          </>
        )}

        {step === 'slots' && (
          <>
            <div className="space-y-2">
              {types.length > 1 && <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1">{types.map((t) => <button key={t.id} onClick={() => { setTypeId(t.id); setGameId(''); setPlayers((p) => Math.min(p, t.maxPlayers)); }} className={`press shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium ${t.id === typeId ? 'border-brand bg-brand text-white shadow-[var(--shadow-brand)]' : 'border-slate-200 bg-white'}`}>{t.name}</button>)}</div>}
              <div className="grid grid-cols-3 gap-2">
                <Chip label="Date"><DatePicker variant="bare" min={localDateInput()} value={date} onChange={setDate} /></Chip>
                <Chip label="Duration"><Select variant="bare" title="Duration" value={duration} onChange={setDuration} options={durations.map((d) => ({ value: d, label: fmtDuration(d) }))} /></Chip>
                <Chip label="Players"><Select variant="bare" title="Players" value={Math.min(players, maxPlayers)} onChange={setPlayers} options={Array.from({ length: maxPlayers }, (_, i) => ({ value: i + 1, label: `${i + 1} ${i === 0 ? 'player' : 'players'}` }))} /></Chip>
              </div>
            </div>
            {slotsLoading ? <div className="grid grid-cols-3 gap-2">{Array.from({ length: 9 }, (_, i) => <div key={i} className="skeleton h-14" />)}</div> : times.length === 0 ? (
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
              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3"><span className="font-bold">Total</span><span className="text-xl font-bold">{inr(quote.total)}</span></div>
            </Card>
            <label className="flex items-center gap-2 rounded-2xl bg-white p-3 text-sm font-semibold shadow-sm">
              <input type="checkbox" checked={useReward} onChange={(e) => { setUseReward(e.target.checked); void getQuote(e.target.checked); }} className="h-4 w-4 accent-[#00d26a]" />Use my free loyalty hours if available
            </label>
            {!zeroTotal && (
              <div className="space-y-3">
                <p className="text-sm font-semibold">How will you pay?</p>
                <div className="grid grid-cols-2 gap-2">
                  {([['upi', 'UPI', 'Pay now, enter the UTR'], ['cash', 'Pay at venue', 'Cash at the desk']] as const).map(([k, t, h]) => (
                    <button key={k} type="button" onClick={() => setMethod(k)} aria-pressed={method === k} className={`rounded-2xl border p-3 text-left transition ${method === k ? 'border-brand bg-brand-soft' : 'border-slate-200 bg-white'}`}>
                      <span className="block text-sm font-semibold">{t}</span><span className="block text-xs text-slate-500">{h}</span>
                    </button>
                  ))}
                </div>
                {method === 'upi' ? (
                  <div className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
                    <p><IndianRupee className="mr-1 inline h-4 w-4" />Pay <b>{inr(quote.total)}</b> to the venue by UPI (ask at the desk for their UPI ID or QR), then enter the transaction reference below.</p>
                    <label className="mt-2 block"><span className="mb-1 block text-xs font-semibold">UTR / UPI transaction reference</span>
                      <input value={utr} onChange={(e) => setUtr(e.target.value.replace(/s/g, ''))} maxLength={30} placeholder="e.g. 412345678901" inputMode="text" autoCapitalize="characters" className="h-11 w-full rounded-xl border border-amber-200 bg-white px-3 text-[15px] tracking-wide" />
                    </label>
                    <p className="mt-2 text-xs">The venue checks the UTR against their bank and confirms your booking. Your slot is held until then.</p>
                  </div>
                ) : (
                  <p className="rounded-2xl bg-slate-50 p-3 text-sm text-slate-600">Your slot is confirmed now. Pay <b>{inr(quote.total)}</b> in cash at the venue when you arrive.</p>
                )}
              </div>
            )}
            <ErrorNote message={err} />
            <Button loading={busy} onClick={confirm}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Confirm booking</Button>
          </>
        )}
      </div>
    </div>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-4 py-1 text-sm"><span className="text-slate-500">{k}</span><span className="text-right font-bold">{v}</span></div>;

const Chip = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-2.5"><div className="eyebrow mb-1 !text-[10px]">{label}</div>{children}</div>
);

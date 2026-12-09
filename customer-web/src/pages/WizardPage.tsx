import { ArrowLeft, CalendarDays, Check, ChevronDown, Clock, Gamepad2, IndianRupee, Loader2, Users } from 'lucide-react';
import { DatePicker, Select, Sheet } from '../components/Picker';
import { iconFor, isBookable, kindOf, KIND_STYLE } from '../components/category';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, ErrorNote, Field, inputCls, PageHeader, Spinner } from '../components/ui';
import { api, ApiError, type Booking, type Quote, type Slot } from '../lib/api';
import { CheckInCode } from '../components/CheckInCode';
import { fmtDate, fmtDuration, fmtTime, inr, localDateInput, totalText } from '../lib/format';
import { useAsync, useVenue } from '../lib/venue';
import { UPI, upiLink } from '../lib/upi';
import { scrollToTop } from '../lib/scroll';

type Step = 'setup' | 'slots' | 'options' | 'review' | 'done';

/** The game step's explicit "Other / switch during session" choice: counts as a game, priced at the plain station rate, sent as `gameChoice: 'other'` (no gameId). */
const OTHER_GAME = 'other';
const OTHER_GAME_LABEL = 'Other / switch during session';
const OTHER_GAME_HINT = 'You can change the game at the venue during your session. Your booking is priced at the normal station rate.';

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

  const allTypes = cat.data?.stationTypes ?? [];
  const types = allTypes; // the sheet also lists types that are coming soon, but they cannot be chosen
  const bookable = allTypes.filter(isBookable);
  const [typeOpen, setTypeOpen] = useState(false);
  useEffect(() => {
    if (!bookable.length || bookable.some((t) => t.id === typeId)) return;
    if (skipSetup && !typeId) return; // nothing chosen yet: the type sheet opens instead
    setTypeId(bookable[0]!.id);
  }, [bookable.map((t) => t.id).join(','), typeId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (step === 'slots' && cat.data && !bookable.some((t) => t.id === typeId)) setTypeOpen(true); }, [step, cat.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseType = (id: string) => { const t = bookable.find((x) => x.id === id); if (!t) return; setTypeId(id); setGameId(''); setPlayers((p) => Math.min(p, t.maxPlayers)); setTypeOpen(false); };
  const type = bookable.find((t) => t.id === typeId);
  /** The server refuses a booking without a game unless the venue turned the rule off; the screen follows the same rule. */
  const requireGame = info.data?.booking.requireGame ?? true;
  const durations = info.data?.booking.allowedDurationsMinutes ?? [60, 90, 120, 180, 240];
  useEffect(() => { if (!durations.includes(duration)) setDuration(durations.includes(60) ? 60 : durations[0]!); }, [durations.join(','), duration]); // eslint-disable-line react-hooks/exhaustive-deps
  const gamesOfType = (cat.data?.games ?? []).filter((g) => !type || g.stationIds.length === 0 || g.stationIds.some((s) => type.stations.some((x) => x.id === s)));
  const maxPlayers = type?.maxPlayers ?? 8;
  /** Games that cost extra or have their own rate: the customer should pick them to see the real price. */

  /** One entry per start time: the stations still free, or none if it is booked. Times outside opening hours are left out. */
  const times = useMemo(() => {
    const m = new Map<string, { free: string[]; busy: boolean; part: number; closing: boolean; partStation: string }>();
    for (const s of slots) {
      const e = m.get(s.startAt) ?? m.set(s.startAt, { free: [], busy: false, part: 0, closing: false, partStation: '' }).get(s.startAt)!;
      if (s.status === 'full') e.free.push(s.stationId);
      else {
        if (s.reasons.includes('station_busy') || s.reasons.includes('closing_soon')) e.busy = true;
        // Shorter than asked but still bookable: the longest stretch any station has from this start.
        if (s.status === 'partial' && s.availableMinutes > e.part) { e.part = s.availableMinutes; e.closing = s.reasons.includes('closing_soon') && !s.reasons.includes('station_busy'); e.partStation = s.stationId; }
      }
    }
    const shortest = Math.min(...durations);
    return [...m.entries()].filter(([, e]) => e.free.length > 0 || e.busy).sort((x, y) => x[0].localeCompare(y[0])).map(([t, e], n) => {
      const fit = e.free.length === 0 ? Math.max(0, ...durations.filter((d) => d <= e.part && d >= shortest)) : 0;
      return { t, free: e.free, n, fit, closing: e.closing, partStation: e.partStation };
    });
  }, [slots, durations.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const hourOf = (iso: string) => Number(new Date(iso).toLocaleString('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: venue?.timezone })) % 24;
  const groups = useMemo(() => {
    const defs = [['Morning', 0, 12], ['Afternoon', 12, 17], ['Evening', 17, 21], ['Night', 21, 24]] as const;
    return defs.map(([label, from, to]) => ({ label, items: times.filter((e) => { const h = hourOf(e.t); return h >= from && h < to; }) })).filter((g) => g.items.length > 0);
  }, [times, venue?.timezone]); // eslint-disable-line react-hooks/exhaustive-deps
  const freeStations = times.find((e) => e.t === startAt)?.free ?? [];
  const station = type?.stations.find((s) => s.id === stationId);
  const kind = type ? kindOf(type.name) : 'other';
  /** A game tied to an accessory (a VR title, a wheel title) belongs to that category only: VR lists just the VR titles, the wheel category just the wheel titles, and the others never list them. */
  const catAccIds = kind === 'vr' || kind === 'racing' ? (cat.data?.accessories ?? []).filter((a) => kindOf(a.name) === kind).map((a) => a.id) : [];
  const games = gamesOfType.filter((g) => (catAccIds.length ? g.accessoryIds.some((id) => catAccIds.includes(id)) : g.accessoryIds.length === 0));
  const special = games.filter((g) => g.pricingMode !== 'free');
  // A game chosen earlier (or from the link) that does not belong to this category is dropped.
  useEffect(() => { if (cat.data && gameId && gameId !== OTHER_GAME && !games.some((g) => g.id === gameId)) setGameId(''); }, [cat.data, typeId, games.map((g) => g.id).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Required but nothing to choose from: the category cannot be booked online, so say so instead of a dead end. */
  const gameMissing = requireGame && !gameId;
  const gameOptions = [...(requireGame ? [] : [{ value: '', label: 'No specific game' }]), ...games.map((g) => ({ value: g.id, label: g.pricingMode !== 'free' ? `${g.name} (special price)` : g.name })), { value: OTHER_GAME, label: OTHER_GAME_LABEL }];
  const gameParam = gameId && gameId !== OTHER_GAME ? { gameId } : {}; // Other is not a game: availability does not filter by it
  const quoteGame = gameId === OTHER_GAME ? { gameChoice: OTHER_GAME } : gameParam;
  /** PCs are handed out automatically: the customer never picks "PC-01" or "PC-02". */
  const hideStations = kind === 'pc';
  /** A station listed under more than one category (the PC that also takes the racing wheel) is the scarce one, so it is given out last. */
  const sharedCount = (id: string) => allTypes.filter((t) => t.stations.some((x) => x.id === id)).length;
  const labelOf = (id: string) => type?.stations.find((x) => x.id === id)?.label ?? '';
  const autoPick = (free: string[]) => [...free].sort((a, b) => sharedCount(a) - sharedCount(b) || labelOf(b).localeCompare(labelOf(a)))[0] ?? '';
  const pickStation = (free: string[]) => (hideStations ? autoPick(free) : free.length === 1 ? free[0]! : '');

  const fail = (x: unknown) => setErr(x instanceof ApiError ? x.message : 'Something went wrong');

  const findSlots = () => {
    if (gameMissing) { setErr('Choose a game to continue.'); return; }
    setErr(null); setStep('slots');
  };

  // Slots are (re)fetched whenever the slots step is showing and a search value changes.
  useEffect(() => {
    if (step !== 'slots' || !venueId || !typeId || !type || gameMissing) return;
    const key = [venueId, typeId, date, duration, players, gameId].join('|');
    if (lastKey.current === key) return;
    lastKey.current = key;
    let live = true;
    setErr(null); setSlotsLoading(true); setStartAt(''); setStationId('');
    const from = new Date(`${date}T00:00:00`);
    const to = new Date(from.getTime() + 24 * 3600_000 - 1000);
    api.availability(venueId, { stationTypeId: typeId, players, ...gameParam, from: from.toISOString(), to: to.toISOString(), durationMinutes: duration })
      .then((r) => { if (live) setSlots(r.slots); })
      .catch((x) => { if (live) { lastKey.current = ''; fail(x); } })
      .finally(() => { if (live) setSlotsLoading(false); });
    return () => { live = false; };
  }, [step, venueId, typeId, type, date, duration, players, gameId, gameMissing]); // eslint-disable-line react-hooks/exhaustive-deps

  const pendingStart = useRef<{ t: string; station: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pickShorter = (e: { t: string; fit: number; closing: boolean; partStation: string }) => {
    setNotice(`Only ${fmtDuration(e.fit)} is available from ${fmtTime(e.t, venue?.timezone)} ${e.closing ? 'because the venue closes then' : 'because the next session starts then'}, so we set your session to ${fmtDuration(e.fit)}.`);
    pendingStart.current = { t: e.t, station: e.partStation };
    setDuration(e.fit);
  };
  // After the slots reload for the shorter duration, select the start the customer tapped.
  useEffect(() => {
    const p = pendingStart.current;
    if (!p || slotsLoading || lastKey.current !== [venueId, typeId, date, duration, players, gameId].join('|')) return;
    const hit = times.find((x) => x.t === p.t && x.free.length > 0);
    if (hit) { setStartAt(p.t); setStationId(hideStations ? autoPick(hit.free) : hit.free.includes(p.station) ? p.station : hit.free.length === 1 ? hit.free[0]! : ''); }
    pendingStart.current = null;
  }, [times, slotsLoading]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickTime = (t: string) => {
    setNotice(null); setStartAt(t); const f = times.find((e) => e.t === t)?.free ?? []; setStationId(pickStation(f)); };
  const accessories = (cat.data?.accessories ?? []).filter((a) => (a.stationIds.length === 0 || a.stationIds.includes(stationId)) && (!gameId || gameId === OTHER_GAME || (cat.data?.games.find((g) => g.id === gameId)?.accessoryIds.includes(a.id) ?? true)));
  const maxAcc = info.data?.booking.maxAccessoriesPerBooking ?? 0;
  /** Booking the VR or racing-wheel category always carries that headset or wheel: it is what sets the price. */
  const requiredAccIds = kind === 'vr' || kind === 'racing'
    ? (cat.data?.accessories ?? []).filter((a) => kindOf(a.name) === kind && (a.stationIds.length === 0 || a.stationIds.includes(stationId))).map((a) => a.id)
    : [];
  const optionalAccessories = accessories.filter((a) => !requiredAccIds.includes(a.id));
  const accSlots = Math.max(0, maxAcc - requiredAccIds.length);
  const effAcc = [...new Set([...requiredAccIds, ...accIds.filter((id) => !requiredAccIds.includes(id))])];

  const getQuote = async (rewards: boolean) => {
    setErr(null); setBusy(true);
    try {
      let q: Quote;
      try {
        q = await api.quote(venueId, { stationId, players, startAt, durationMinutes: duration, ...quoteGame, ...(effAcc.length ? { accessoryIds: effAcc } : {}), ...(rewards ? { rewardMinutes: duration } : {}) });
      } catch (x) {
        if (rewards) { setUseReward(false); q = await api.quote(venueId, { stationId, players, startAt, durationMinutes: duration, ...quoteGame, ...(effAcc.length ? { accessoryIds: effAcc } : {}) }); setErr('Not enough free hours for this session, showing the normal price.'); }
        else throw x;
      }
      setQuote(q); setStep('review');
    } catch (x) { fail(x); } finally { setBusy(false); }
  };

  useEffect(() => { scrollToTop(); }, [step]); // each wizard step starts at the top
  const [method, setMethod] = useState<'upi' | 'cash'>('upi');
  const [utr, setUtr] = useState('');
  // A quote only shows the price and holds nothing. The checkout hold (7 minutes) is taken when this review screen opens and released the moment
  // the person leaves it: going back, a new price (reward toggle), the timer ending, leaving the page or closing the tab.
  const [holdEnd, setHoldEnd] = useState<string | null>(null);
  useEffect(() => {
    setHoldEnd(null);
    if (step !== 'review' || !quote || !venueId) return;
    const quoteId = quote.quoteId;
    let live = true;
    let holdId = '';
    const taking = api.holdQuote(venueId, quoteId)
      .then((h) => { holdId = h.holdId; if (live) setHoldEnd(h.expiresAt); return h; })
      .catch((x) => { if (live) { setQuote(null); setStep('slots'); lastKey.current = ''; fail(x); } return null; });
    // Release exactly the hold this screen took (a late release must never free a newer hold on the same quote).
    const onHide = () => { if (holdId) void api.releaseHold(venueId, quoteId, holdId); };
    window.addEventListener('pagehide', onHide);
    return () => { live = false; window.removeEventListener('pagehide', onHide); void taking.then((h) => { if (h) void api.releaseHold(venueId, quoteId, h.holdId); }); };
  }, [step, quote?.quoteId, venueId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (step !== 'review' || !quote || !holdEnd) { setLeft(null); return; }
    const end = new Date(holdEnd).getTime();
    const tick = () => {
      const ms = end - Date.now();
      if (ms <= 0) { setLeft(0); setQuote(null); setStep('slots'); setErr('Your 7 minute hold on this slot ended and it was released. Pick the slot again to continue.'); return false; }
      setLeft(Math.ceil(ms / 1000)); return true;
    };
    if (!tick()) return;
    const t = setInterval(() => { if (!tick()) clearInterval(t); }, 1000);
    return () => clearInterval(t);
  }, [step, quote, holdEnd]);
  const zeroTotal = Number(quote?.total.amountMinor ?? 0) === 0;
  const utrOk = /^[A-Za-z0-9]{6,30}$/.test(utr.trim());
  const confirm = async () => {
    if (!quote || !holdEnd) return;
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
        <h1 className="enter mt-5 text-2xl font-semibold tracking-[-0.03em]" style={{ ['--i' as string]: 3 }}>{booking.awaitingPayment ? 'Slot held!' : booking.paymentStatus === 'unpaid' || booking.paymentStatus === 'part_paid' ? 'Booked!' : 'Booking confirmed!'}</h1>
        <p className="mt-1 text-sm text-slate-500">Reference <b className="text-ink">{booking.reference}</b></p>
        <Card className="mt-6 w-full text-left">
          <Row k="When" v={`${fmtDate(booking.startAt, tz)}, ${fmtTime(booking.startAt, tz)}`} /><Row k="Station" v={booking.station.label} /><Row k="Total" v={totalText(booking)} />
        </Card>
        {booking.checkInCode && <div className="mt-4 w-full"><CheckInCode code={booking.checkInCode} /></div>}
        {booking.awaitingPayment && booking.awaitingMethod === 'cash' && (
          <p className="mt-4 rounded-2xl bg-amber-50 p-3 text-left text-sm text-amber-800">
            Held until the venue confirms your payment. You pay <b>{inr(booking.total)}</b> in cash at the venue.{booking.payBy && <> Your slot is held until {fmtDate(booking.payBy, tz)}, {fmtTime(booking.payBy, tz)}.</>}
          </p>
        )}
        {booking.awaitingPayment && booking.awaitingMethod !== 'cash' && (
          <p className="mt-4 rounded-2xl bg-amber-50 p-3 text-left text-sm text-amber-800">
            <IndianRupee className="mr-1 inline h-4 w-4" />We have your UTR. Held until the venue confirms your payment of <b>{inr(booking.total)}</b>.{booking.payBy && <> Your slot is held until {fmtDate(booking.payBy, tz)}, {fmtTime(booking.payBy, tz)}.</>}
          </p>
        )}
        {booking.paymentDueAtVenue && <p className="mt-4 rounded-2xl bg-slate-50 p-3 text-left text-sm text-slate-600">Pay <b>{inr(booking.total)}</b> in cash at the venue when you arrive.</p>}
        <div className="mt-6 w-full space-y-2"><Button onClick={() => nav(`/bookings/${booking.id}`, { replace: true })}>View booking</Button><Link to="/" className="block text-sm font-bold text-brand-dark">Back to home</Link></div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      <PageHeader title="Book a session" back={<button aria-label="Back" onClick={back} className="press flex h-9 w-9 items-center justify-center rounded-full bg-white shadow-[var(--shadow-soft)]"><ArrowLeft className="h-4 w-4" /></button>} />
      <div className="flex-1 space-y-4 px-5 pb-6">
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
              <div className="flex flex-wrap gap-2">{bookable.map((t) => <button key={t.id} onClick={() => { setTypeId(t.id); setGameId(''); setPlayers((p) => Math.min(p, t.maxPlayers)); }} className={`rounded-full border px-4 py-2 text-sm font-bold ${t.id === typeId ? 'border-brand bg-brand text-white' : 'border-slate-200 bg-white'}`}>{t.name}</button>)}</div>
            </Field>
            <Field label="Date"><DatePicker min={localDateInput()} value={date} onChange={setDate} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Duration"><Select title="Duration" value={duration} onChange={setDuration} options={durations.map((d) => ({ value: d, label: fmtDuration(d) }))} /></Field>
              <Field label="Players"><Select title="Players" value={Math.min(players, maxPlayers)} onChange={setPlayers} options={Array.from({ length: maxPlayers }, (_, i) => ({ value: i + 1, label: String(i + 1) }))} /></Field>
            </div>
            <Field label={requireGame ? 'Game' : 'Game (optional)'}>
              <Select title="Game" placeholder="Choose a game" value={gameId} onChange={setGameId} options={gameOptions} />
              {gameId === OTHER_GAME && <p className="mt-1 text-xs text-slate-500">{OTHER_GAME_HINT}</p>}
            </Field>
            <ErrorNote message={err} />
            <Button disabled={gameMissing} onClick={findSlots}>{gameMissing ? 'Choose a game to continue' : 'Find available slots'}</Button>
          </>
        )}

        {step === 'slots' && (
          <>
            <div className="sticky top-0 z-10 -mx-5 space-y-2.5 bg-[#f6f8fa]/90 px-5 pb-3 pt-1 backdrop-blur-md">
              <button type="button" onClick={() => setTypeOpen(true)} aria-haspopup="dialog" className="press flex h-12 w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white pl-2 pr-3 text-left shadow-[var(--shadow-soft)]">
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${type ? KIND_STYLE[kindOf(type.name)].chip : 'bg-slate-100 text-slate-400'}`}>{(() => { const I = type ? iconFor(type.name) : Gamepad2; return <I className="h-4 w-4" />; })()}</span>
                <span className="min-w-0 flex-1"><span className="eyebrow block !text-[10px] leading-none">Experience</span><span className="mt-0.5 block truncate text-[14px] font-semibold leading-tight">{type?.name ?? 'Choose an experience'}</span></span>
                <span className="text-xs font-semibold text-brand-dark">Change</span><ChevronDown className="h-4 w-4 text-slate-400" />
              </button>
              <div className="grid grid-cols-3 divide-x divide-brand/15 rounded-2xl bg-gradient-to-br from-brand-soft to-white p-1 shadow-[var(--shadow-lift)] ring-1 ring-brand/20">
                <Chip icon={CalendarDays} label="Date"><DatePicker variant="bare" min={localDateInput()} value={date} onChange={setDate} /></Chip>
                <Chip icon={Clock} label="Duration"><Select variant="bare" title="Duration" value={duration} onChange={setDuration} options={durations.map((d) => ({ value: d, label: fmtDuration(d) }))} /></Chip>
                <Chip icon={Users} label="Players"><Select variant="bare" title="Players" value={Math.min(players, maxPlayers)} onChange={setPlayers} options={Array.from({ length: maxPlayers }, (_, i) => ({ value: i + 1, label: `${i + 1} ${i === 0 ? 'player' : 'players'}` }))} /></Chip>
              </div>
              {special.length > 0 && (
                <button type="button" onClick={() => special.length === 1 && setGameId(special[0]!.id)} className="flex w-full items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-left text-[13px] text-amber-900">
                  <Gamepad2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span><b>{special.map((g) => g.name).join(', ')}</b> {special.length === 1 ? 'is' : 'are'} priced differently. Select {special.length === 1 ? 'it' : 'the game'} below to see the exact price.</span>
                </button>
              )}
              {games.length > 0 && (
                <div className="rounded-2xl bg-white p-1 shadow-[var(--shadow-soft)] ring-1 ring-slate-200">
                  <Chip icon={Gamepad2} label="Game"><Select variant="bare" title="Game" placeholder="Choose a game" value={gameId} onChange={setGameId} options={gameOptions} /></Chip>
                </div>
              )}
            </div>

            {!type ? (
              <Card className="text-center text-sm text-slate-500"><Gamepad2 className="mx-auto mb-2 h-6 w-6 text-slate-300" />Choose an experience to see its slots.</Card>
            ) : gameMissing ? (
              <Card className="text-center text-sm text-slate-500"><Gamepad2 className="mx-auto mb-2 h-6 w-6 text-slate-300" />Choose a game above to see its available slots.</Card>
            ) : slotsLoading ? <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{Array.from({ length: 12 }, (_, i) => <div key={i} className="skeleton h-14" />)}</div> : times.length === 0 ? (
              <Card className="text-center text-sm text-slate-500"><Clock className="mx-auto mb-2 h-6 w-6 text-slate-300" />No slots that day. Try another date or a shorter duration.</Card>
            ) : (
              <div className="relative">
                <div className="space-y-4 pb-40">
                  {groups.map((g) => (
                    <section key={g.label}>
                      <h3 className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.08em] text-slate-400">{g.label}<span className="h-px flex-1 bg-slate-200" /></h3>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {g.items.map((e) => {
                          const shorter = e.free.length === 0 && e.fit > 0;
                          const booked = e.free.length === 0 && !shorter;
                          const sel = e.t === startAt;
                          return (
                            <button key={e.t} type="button" disabled={booked} aria-pressed={sel} onClick={() => (shorter ? pickShorter(e) : pickTime(e.t))} style={{ animationDelay: `${Math.min(e.n, 14) * 22}ms` }}
                              className={`enter flex flex-col items-center rounded-xl border py-2 text-[13px] font-semibold tnum transition duration-200 ease-[var(--ease-spring)] ${booked ? 'cursor-not-allowed border-slate-200/70 bg-slate-100 text-slate-400' : shorter ? 'press border-amber-300 bg-amber-50 hover:border-amber-400' : sel ? 'scale-[1.04] border-brand bg-brand text-white shadow-[var(--shadow-brand)]' : 'press border-slate-200 bg-white hover:-translate-y-0.5 hover:border-brand/60'}`}>
                              <span className={booked ? 'line-through decoration-slate-300' : ''}>{fmtTime(e.t, tz)}</span>
                              <span className={`text-[10px] font-medium ${booked ? 'text-slate-400' : sel ? 'text-white/85' : 'text-slate-400'}`}>{booked ? 'Booked' : shorter ? `Book ${fmtDuration(e.fit)}` : `${e.free.length} free`}</span>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              </div>
            )}
            {notice && <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-800">{notice}</p>}
            <ErrorNote message={err} />
          </>
        )}

        {step === 'options' && (
          <>
            <Field label={`Add accessories (up to ${accSlots})`}>
              <div className="space-y-2">{optionalAccessories.map((a) => { const on = accIds.includes(a.id); return (
                <button key={a.id} onClick={() => setAccIds(on ? accIds.filter((x) => x !== a.id) : accIds.length < accSlots ? [...accIds, a.id] : accIds)} className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left text-sm font-bold ${on ? 'border-brand bg-brand-soft' : 'border-slate-200 bg-white'}`}>{a.name}<span className="text-xs text-slate-400">{a.pricingMode === 'free' ? 'Free' : 'Extra'}</span></button>
              ); })}</div>
            </Field>
            <ErrorNote message={err} />
          </>
        )}

        {step === 'review' && quote && (
          <>
            {left === null && <p role="status" className="flex items-center gap-2 rounded-2xl bg-amber-50 p-3 text-sm font-semibold text-amber-800"><Loader2 className="h-4 w-4 animate-spin" />Reserving your slot</p>}
            {left !== null && (
              <p role="timer" aria-live="off" className={`flex items-center justify-between rounded-2xl p-3 text-sm font-semibold ${left <= 60 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>
                <span className="flex items-center gap-2"><Clock className="h-4 w-4" />We are holding this slot for you</span>
                <span className="tnum">{String(Math.floor(left / 60)).padStart(2, '0')}:{String(left % 60).padStart(2, '0')}</span>
              </p>
            )}
            <Card>
              <Row k="Venue" v={venue?.name ?? ''} /><Row k="Experience" v={hideStations ? (type?.name ?? '') : `${type?.name} (${station?.label})`} />
              <Row k="When" v={`${fmtDate(startAt, tz)}, ${fmtTime(startAt, tz)}`} /><Row k="Duration" v={fmtDuration(duration)} /><Row k="Players" v={String(players)} />
              {(games.length > 0 || gameId === OTHER_GAME) && <Row k="Game" v={gameId === OTHER_GAME ? 'Other' : games.find((g) => g.id === gameId)?.name ?? 'No specific game'} />}
              {effAcc.length > 0 && <Row k="Accessories" v={effAcc.map((id) => cat.data?.accessories.find((a) => a.id === id)?.name).join(', ')} />}
              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3"><span className="font-bold">Total</span><span className="text-xl font-bold">{inr(quote.total)}</span></div>
              {Number(quote.total.amountMinor) === 0 && <p className="mt-2 rounded-xl bg-brand-soft p-2 text-xs text-brand-dark">This session costs nothing: it is covered by your membership hours or free time.</p>}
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
                    <p><IndianRupee className="mr-1 inline h-4 w-4" />Pay <b>{inr(quote.total)}</b> to <b>{UPI.name}</b> by UPI, then enter the transaction reference below.</p>
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-white p-2.5">
                      <div className="min-w-0"><div className="text-[11px] font-semibold uppercase text-slate-400">UPI ID</div><div className="truncate text-[15px] font-bold">{UPI.id}</div><div className="text-xs text-slate-500">{UPI.phone}</div></div>
                      <button type="button" onClick={() => void navigator.clipboard?.writeText(UPI.id)} className="press shrink-0 rounded-lg border border-amber-200 px-3 py-1.5 text-xs font-semibold">Copy</button>
                    </div>
                    <a href={upiLink(quote.total.amountMinor, 'BookMyZone booking')} className="press mt-2 flex h-10 items-center justify-center rounded-xl bg-amber-500 text-sm font-semibold text-white md:hidden">Open UPI app</a>
                    <label className="mt-2 block"><span className="mb-1 block text-xs font-semibold">UTR / UPI transaction reference</span>
                      <input value={utr} onChange={(e) => setUtr(e.target.value.replace(/\s/g, ''))} maxLength={30} placeholder="e.g. 412345678901" inputMode="text" autoCapitalize="characters" className="h-11 w-full rounded-xl border border-amber-200 bg-white px-3 text-[15px] tracking-wide" />
                    </label>
                    <p className="mt-2 text-xs">The venue checks the UTR against their bank and confirms your booking. Your slot is held until then.</p>
                  </div>
                ) : (
                  <p className="rounded-2xl bg-slate-50 p-3 text-sm text-slate-600">Your slot is held until the venue confirms your payment. You pay <b>{inr(quote.total)}</b> in cash at the venue when you arrive.</p>
                )}
              </div>
            )}
            <ErrorNote message={err} />
          </>
        )}
      </div>
      {(step === 'slots' || step === 'options' || step === 'review') && (step !== 'review' || quote) && (
        <div className="sticky bottom-0 z-20 mt-auto border-t border-slate-200/80 bg-white/90 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-12px_30px_-18px_rgb(15_23_42/.25)] backdrop-blur-md">
          {step === 'slots' && (
            <>
              {startAt && freeStations.length > 1 && !hideStations && (
                <div className="-mx-5 mb-2.5 flex gap-2 overflow-x-auto px-5 pb-0.5 [scrollbar-width:none]" aria-label="Stations">
                  {freeStations.map((id) => { const s = type?.stations.find((x) => x.id === id); return <button key={id} type="button" onClick={() => setStationId(id)} aria-pressed={id === stationId} className={`press shrink-0 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold ${id === stationId ? 'border-brand bg-brand text-white shadow-[var(--shadow-brand)]' : 'border-slate-200 bg-white'}`}>{s?.label ?? 'Station'}</button>; })}
                </div>
              )}
              <div className="mb-2.5 flex items-center justify-between gap-3 text-[13px]">
                <span className="min-w-0 truncate font-semibold tnum">{startAt ? `${fmtDate(startAt, tz)} · ${fmtTime(startAt, tz)} · ${fmtDuration(duration)}` : <span className="font-medium text-slate-400">Pick a time to continue</span>}</span>
                {station && !hideStations && <span className="shrink-0 rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand-dark">{station.label}</span>}
              </div>
              <Button disabled={!startAt || !stationId} loading={busy} onClick={() => (accSlots > 0 && optionalAccessories.length > 0 ? setStep('options') : getQuote(false))}>{stationId ? 'Continue' : startAt ? 'Choose a station' : 'Choose a station'}</Button>
            </>
          )}
          {step === 'options' && <Button loading={busy} onClick={() => getQuote(false)}>See price</Button>}
          {step === 'review' && quote && (
            <>
              <div className="mb-2.5 flex items-center justify-between text-sm"><span className="text-slate-500">Total</span><span className="tnum text-lg font-semibold">{inr(quote.total)}</span></div>
              <Button loading={busy} disabled={!holdEnd} onClick={confirm}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Confirm booking</Button>
            </>
          )}
        </div>
      )}
      <Sheet open={typeOpen} title="Choose an experience" onClose={() => setTypeOpen(false)}>
        <ul className="max-h-[60dvh] space-y-2 overflow-y-auto px-4 pb-2 pt-2">
          {types.map((t) => {
            const k = kindOf(t.name); const I = iconFor(t.name); const ok = isBookable(t); const on = t.id === typeId;
            return (
              <li key={t.id}>
                <button type="button" disabled={!ok} onClick={() => chooseType(t.id)} className={`press flex w-full items-center gap-3 rounded-2xl border p-3 text-left ${on ? 'border-brand bg-brand-soft' : 'border-slate-200 bg-white'} ${ok ? 'hover:border-brand/60' : 'cursor-not-allowed opacity-55'}`}>
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${KIND_STYLE[k].chip}`}><I className="h-5 w-5" /></span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{t.name}</span><span className="block text-xs text-slate-400">{ok ? `${t.stations.length} ${t.stations.length === 1 ? 'seat' : 'seats'}` : 'Coming soon'}</span></span>
                  {ok && t.startingRatePerHourMinor && <span className="shrink-0 text-right text-xs text-slate-400">From<b className="tnum block text-[15px] text-ink">{inr(t.startingRatePerHourMinor)}<span className="text-xs font-normal text-slate-400">/hr</span></b></span>}
                  {on && <Check className="h-4 w-4 shrink-0 text-brand-dark" />}
                </button>
              </li>
            );
          })}
        </ul>
      </Sheet>
    </div>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-4 py-1 text-sm"><span className="text-slate-500">{k}</span><span className="text-right font-bold">{v}</span></div>;

const Chip = ({ label, icon: Icon, children }: { label: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) => (
  <div className="min-w-0 px-3 py-2"><div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[.08em] text-brand-dark/80"><Icon className="h-3 w-3" />{label}</div>{children}</div>
);

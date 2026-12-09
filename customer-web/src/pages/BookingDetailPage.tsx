import { ArrowLeft, IndianRupee } from 'lucide-react';
import { useState } from 'react';
import { Sheet } from '../components/Picker';
import { useNavigate, useParams } from 'react-router-dom';
import { Badge, Button, Card, ErrorNote, PageHeader, Spinner } from '../components/ui';
import { api, errorMessage, type CancelPreview, type CancelResult } from '../lib/api';
import BarSection from '../components/BarSection';
import { CheckInCode } from '../components/CheckInCode';
import { fmtDate, fmtDuration, fmtTime, inr, paymentBadge, stateText, stateTone, totalText } from '../lib/format';
import { useAsync } from '../lib/venue';

export default function BookingDetailPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const [version, setVersion] = useState(0);
  const { data: b, loading, error } = useAsync(() => api.booking(id), [id, version]);
  const [preview, setPreview] = useState<CancelPreview | null>(null);
  const [result, setResult] = useState<CancelResult | null>(null);
  const [reason, setReason] = useState('');
  const [utr, setUtr] = useState('');
  const [utrSent, setUtrSent] = useState(false);
  const sendUtr = async () => { setErr(null); setBusy(true); try { await api.submitUtr(id, utr); setUtrSent(true); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); } };
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const review = async () => { setErr(null); setBusy(true); try { setReason(''); setPreview(await api.cancelPreview(id)); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); } };
  const confirm = async () => { if (!preview || reason.trim().length < 3) return; setErr(null); setBusy(true); try { setResult(await api.cancelBooking(id, preview.previewId, reason.trim())); setPreview(null); setVersion((v) => v + 1); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); } };
  const tz = b?.venue.timezone;
  return (
    <div className="pb-8">
      <PageHeader title="Booking details" back={<button aria-label="Back" onClick={() => nav(-1)} className="flex h-9 w-9 items-center justify-center press rounded-full bg-white shadow-[var(--shadow-soft)]"><ArrowLeft className="h-4 w-4" /></button>} />
      <div className="space-y-4 px-5">
        {loading && <Spinner />}
        {error && <p className="text-sm text-red-600">{error}</p>}
        {b && (
          <>
            <Card className="text-center">
              <span className="inline-flex flex-wrap justify-center gap-1"><Badge tone={stateTone(b)}>{stateText(b)}</Badge>{paymentBadge(b) && <Badge tone={paymentBadge(b)!.tone}>{paymentBadge(b)!.label}</Badge>}</span>
              <p className="mt-3 text-xs font-bold uppercase tracking-wide text-slate-400">Reference</p>
              <p className="text-2xl font-bold tracking-wider">{b.reference}</p>
            </Card>
            {b.checkInCode && <CheckInCode code={b.checkInCode} />}
            {b.barOpen && <BarSection bookingId={b.id} />}
            <Card>
              <R k="Venue" v={b.venue.name} /><R k="Experience" v={b.station.type} /><R k="Station" v={b.station.label} />
              {b.game && <R k="Game" v={b.game} />}{b.accessories.length > 0 && <R k="Accessories" v={b.accessories.join(', ')} />}
              <R k="Date" v={fmtDate(b.startAt, tz)} /><R k="Time" v={`${fmtTime(b.startAt, tz)} to ${fmtTime(b.endAt, tz)}`} /><R k="Duration" v={fmtDuration(b.durationMinutes)} /><R k="Players" v={String(b.players)} />
              {(b.rewardMinutes > 0 || b.includedMinutes > 0) && <R k="Free time used" v={fmtDuration(b.rewardMinutes + b.includedMinutes)} />}
              <div className="mt-2 flex justify-between border-t border-slate-100 pt-3"><span className="font-bold">Total</span><span className="text-lg font-bold">{totalText(b)}</span></div>
            </Card>
            {b.awaitingPayment && b.awaitingMethod === 'cash' && (
              <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-800">Held until the venue confirms your payment. You pay {inr(b.total)} in cash at the venue. {b.payBy && <>Slot held until {fmtDate(b.payBy, tz)}, {fmtTime(b.payBy, tz)}.</>}</p>
            )}
            {b.awaitingPayment && b.awaitingMethod !== 'cash' && (
              <div className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-800">
                <p><IndianRupee className="mr-1 inline h-4 w-4" />Pay {inr(b.total)} by UPI and enter the UTR below. The venue checks it and confirms your payment. {b.payBy && <>Slot held until {fmtDate(b.payBy, tz)}, {fmtTime(b.payBy, tz)}.</>}</p>
                <div className="mt-2 flex gap-2">
                  <input value={utr} onChange={(e) => setUtr(e.target.value.replace(/\s/g, ''))} maxLength={30} placeholder="UTR / transaction reference" className="h-11 min-w-0 flex-1 rounded-xl border border-amber-200 bg-white px-3 text-[15px]" />
                  <button type="button" disabled={busy || !/^[A-Za-z0-9]{6,30}$/.test(utr)} onClick={sendUtr} className="rounded-xl bg-brand px-4 text-sm font-semibold text-white disabled:opacity-50">{utrSent ? 'Update' : 'Submit'}</button>
                </div>
                {utrSent && <p className="mt-1 text-xs">UTR sent to the venue.</p>}
              </div>
            )}
            {b.paymentDueAtVenue && <p className="rounded-2xl bg-slate-50 p-3 text-sm text-slate-600">Pay {inr(b.total)} in cash at the venue when you arrive.</p>}
            {result && (
              <p className="rounded-2xl bg-brand-soft p-3 text-sm text-brand-dark">Booking cancelled.{result.refund && Number(result.refund.refunded.amountMinor) > 0 ? <> Your refund of <b>{inr(result.refund.refunded)}</b> has been passed to the venue, who will send it back to your UPI and may contact you.</> : ' No payment is due.'}</p>
            )}
            <ErrorNote message={err} />
            {b.canCancel && <Button variant="danger" loading={busy && !preview} onClick={review}>Cancel booking</Button>}
          </>
        )}
      </div>
      <Sheet open={!!preview} title="Cancel this booking?" onClose={() => setPreview(null)}>
        {preview && (
          <div className="space-y-3 px-5 pb-2 pt-2">
            <div className="rounded-2xl bg-slate-50 p-3 text-sm">
              <R k="You paid" v={inr(preview.paid)} />
              <R k="Cancellation fee" v={inr(preview.fee)} />
              <div className="mt-1 flex justify-between border-t border-slate-200 pt-2"><span className="font-bold">Refund</span><span className="text-lg font-bold text-brand-dark">{inr(preview.refund)}</span></div>
            </div>
            <p className="text-sm text-slate-500">{preview.note}</p>
            {preview.freeHoursReturnedMinutes > 0 && <p className="text-sm text-slate-500">{fmtDuration(preview.freeHoursReturnedMinutes)} of free time goes back to your balance.</p>}
            <label className="block">
              <span className="mb-1 block text-sm font-semibold">Why are you cancelling? <span className="text-red-500">*</span></span>
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} placeholder="Tell the venue the reason so they can process your refund" className="w-full resize-none rounded-xl border border-slate-200 bg-white p-3 text-[15px] focus-visible:border-brand" />
            </label>
            <ErrorNote message={err} />
            <Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={confirm}>Yes, cancel booking</Button>
            <Button variant="ghost" onClick={() => setPreview(null)}>Keep booking</Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
const R = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-4 py-1 text-sm"><span className="text-slate-500">{k}</span><span className="text-right font-bold">{v}</span></div>;

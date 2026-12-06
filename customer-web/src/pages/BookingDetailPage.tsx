import { ArrowLeft, IndianRupee } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { Badge, Card, PageHeader, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate, fmtDuration, fmtTime, inr, stateLabel } from '../lib/format';
import { useAsync } from '../lib/venue';
import { stateTone } from './BookingsPage';

export default function BookingDetailPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { data: b, loading, error } = useAsync(() => api.booking(id), [id]);
  const tz = b?.venue.timezone;
  return (
    <div className="pb-8">
      <PageHeader title="Booking details" back={<button aria-label="Back" onClick={() => nav(-1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-white shadow-sm"><ArrowLeft className="h-4 w-4" /></button>} />
      <div className="space-y-4 px-5">
        {loading && <Spinner />}
        {error && <p className="text-sm text-red-600">{error}</p>}
        {b && (
          <>
            <Card className="text-center">
              <Badge tone={stateTone(b.state)}>{stateLabel[b.state] ?? b.state}</Badge>
              <p className="mt-3 text-xs font-bold uppercase tracking-wide text-slate-400">Reference</p>
              <p className="text-2xl font-extrabold tracking-wider">{b.reference}</p>
            </Card>
            <Card>
              <R k="Venue" v={b.venue.name} /><R k="Experience" v={b.station.type} /><R k="Station" v={b.station.label} />
              {b.game && <R k="Game" v={b.game} />}{b.accessories.length > 0 && <R k="Accessories" v={b.accessories.join(', ')} />}
              <R k="Date" v={fmtDate(b.startAt, tz)} /><R k="Time" v={`${fmtTime(b.startAt, tz)} to ${fmtTime(b.endAt, tz)}`} /><R k="Duration" v={fmtDuration(b.durationMinutes)} /><R k="Players" v={String(b.players)} />
              {(b.rewardMinutes > 0 || b.includedMinutes > 0) && <R k="Free time used" v={fmtDuration(b.rewardMinutes + b.includedMinutes)} />}
              <div className="mt-2 flex justify-between border-t border-slate-100 pt-3"><span className="font-bold">Total</span><span className="text-lg font-extrabold">{inr(b.total)}</span></div>
            </Card>
            {b.awaitingPayment && (
              <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-800"><IndianRupee className="mr-1 inline h-4 w-4" />Pay {inr(b.total)} by UPI at the venue and quote <b>{b.reference}</b>. {b.payBy && <>Slot held until {fmtDate(b.payBy, tz)}, {fmtTime(b.payBy, tz)}.</>}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
const R = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-4 py-1 text-sm"><span className="text-slate-500">{k}</span><span className="text-right font-bold">{v}</span></div>;

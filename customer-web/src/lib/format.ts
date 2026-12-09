import type { Money, PaymentStatus } from './api';

export const inr = (m: Money | string | number, currency = 'INR') => {
  const minor = typeof m === 'object' ? Number(m.amountMinor) : Number(m);
  const cur = typeof m === 'object' ? m.currency : currency;
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur, maximumFractionDigits: minor % 100 === 0 ? 0 : 2 }).format(minor / 100);
};
/** A booking total for display: a covered booking says so instead of a bare zero. */
export const totalText = (b: { total: Money; includedMinutes: number; rewardMinutes: number }) =>
  Number(b.total.amountMinor) === 0 && b.includedMinutes + b.rewardMinutes > 0 ? (b.includedMinutes > 0 ? 'Included in your membership' : 'Covered by free time') : inr(b.total);
export const fmtDate = (iso: string, tz?: string) => new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: tz });
export const fmtTime = (iso: string, tz?: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: tz });
export const fmtDuration = (min: number) => (min % 60 === 0 ? `${min / 60} hr${min === 60 ? '' : 's'}` : min < 60 ? `${min} min` : `${Math.floor(min / 60)}h ${min % 60}m`);
export const hours = (min: number) => `${Math.round((min / 60) * 10) / 10} hr`;
export const stateLabel: Record<string, string> = {
  pending_payment: 'Held, awaiting payment', confirmed: 'Confirmed', live: 'In session', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No show', expired: 'Expired', released_attention: 'Booked',
};
type Tone = 'green' | 'amber' | 'red' | 'slate';
const MONEY_PENDING: (PaymentStatus | undefined)[] = ['unpaid', 'part_paid'];
/** The state label. A confirmed booking whose money has not arrived is "Booked": the slot is secured, the payment is not. */
export const stateText = (b: { state: string; paymentStatus?: PaymentStatus }) => (b.state === 'confirmed' && MONEY_PENDING.includes(b.paymentStatus) ? 'Booked' : (stateLabel[b.state] ?? b.state));
export const stateTone = (b: { state: string; paymentStatus?: PaymentStatus }): Tone =>
  (b.state === 'confirmed' || b.state === 'released_attention') && MONEY_PENDING.includes(b.paymentStatus) ? 'amber'
    : b.state === 'confirmed' || b.state === 'live' || b.state === 'completed' ? 'green'
      : b.state === 'released_attention' || b.state === 'pending_payment' ? 'amber' : b.state === 'cancelled' || b.state === 'expired' ? 'red' : 'slate';
const PAYMENT_BADGE: Record<PaymentStatus, { label: string; tone: Tone } | null> = {
  paid: { label: 'Paid', tone: 'green' }, part_paid: { label: 'Part paid', tone: 'amber' }, unpaid: { label: 'Unpaid', tone: 'amber' }, awaiting_confirmation: { label: 'Awaiting confirmation', tone: 'amber' }, nothing_due: null,
};
/** The payment status as its own badge; none for cancelled or expired bookings or when nothing is due. */
export const paymentBadge = (b: { state: string; paymentStatus?: PaymentStatus }) => (b.paymentStatus && b.state !== 'cancelled' && b.state !== 'expired' ? PAYMENT_BADGE[b.paymentStatus] : null);
export const localDateInput = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

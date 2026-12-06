import type { Money } from './api';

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
  pending_payment: 'Awaiting payment', confirmed: 'Confirmed', live: 'In session', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No show', expired: 'Expired', released_attention: 'Confirmed',
};
export const localDateInput = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

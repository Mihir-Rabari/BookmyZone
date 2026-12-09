const BASE = `${(import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? ''}/api/v1/customer`;
const TOKEN_KEY = 'bmz.customer.token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export interface FieldError { path: string; message: string; code?: string }
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fieldErrors: FieldError[] = []) { super(message); }
  hasField(code: string) { return this.fieldErrors.some((f) => f.code === code); }
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

async function request<T>(method: string, path: string, body?: unknown, auth = true, keepalive = false): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const token = tokenStore.get();
  if (auth && token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), ...(keepalive ? { keepalive: true } : {}) });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection.');
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    // Envelope is flat ({code,message,fieldErrors}); tolerate a nested `error` wrapper too.
    const e = ((data && typeof data.error === 'object' ? data.error : data) ?? {}) as { code?: string; message?: string; fieldErrors?: FieldError[] };
    if (res.status === 401 && auth) onUnauthorized();
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? `Request failed (${res.status})`, e.fieldErrors ?? []);
  }
  return data as T;
}
export const get = <T,>(p: string) => request<T>('GET', p);
export const post = <T,>(p: string, b?: unknown, auth = true) => request<T>('POST', p, b ?? {}, auth);
export const patch = <T,>(p: string, b: unknown) => request<T>('PATCH', p, b);

// ---- types
export interface Money { amountMinor: string; currency: string }
export interface Profile { id: string; phone: string; name: string; email: string | null; memberSince: string }
export interface Venue { id: string; name: string; timezone: string; currency: string }
export interface VenueInfo extends Venue {
  booking: { slotIntervalMinutes: number; leadTimeMinutes: number; horizonDays: number; allowedDurationsMinutes: number[] | null; minDurationMinutes: number | null; maxDurationMinutes: number | null; maxAccessoriesPerBooking: number; /** A booking must name a game (venue rule, on by default). */ requireGame?: boolean };
  payment: { methods: string[]; note: string };
}
export interface StationType { id: string; name: string; description: string | null; stations: { id: string; label: string; maxPlayers: number }[]; maxPlayers: number; startingRatePerHourMinor: string | null }
export interface Game { id: string; name: string; pricingMode: string; stationIds: string[]; accessoryIds: string[] }
export interface Accessory { id: string; name: string; pricingMode: string; stationIds: string[] }
export interface Catalog { venue: { id: string; name: string; currency: string }; stationTypes: StationType[]; games: Game[]; accessories: Accessory[] }
export interface Slot { startAt: string; endAt: string; stationId: string; status: 'full' | 'partial' | 'unavailable'; availableMinutes: number; reasons: string[] }
export interface Quote { quoteId: string; expiresAt: string; total: Money; lines: { kind: string; description: string; amount: Money; discount: Money }[] }
/** The checkout hold on a quote's station and slot; it exists only while the review screen is open. */
export interface Hold { quoteId: string; holdId: string; expiresAt: string }
/** What the money says about a booking, independent of its state (server `paymentStatus`). */
export type PaymentStatus = 'paid' | 'part_paid' | 'unpaid' | 'nothing_due' | 'awaiting_confirmation';

export interface Booking {
  id: string; reference: string; state: string; bucket: 'upcoming' | 'current' | 'past'; venue: { id: string; name: string; timezone: string };
  station: { label: string; type: string }; game: string | null; accessories: string[]; players: number; startAt: string; endAt: string; durationMinutes: number;
  total: Money; rewardMinutes: number; includedMinutes: number; awaitingPayment: boolean; paymentStatus?: PaymentStatus; awaitingMethod?: 'cash' | 'upi' | null; checkInCode?: string | null; barOpen?: boolean; paymentDueAtVenue: boolean; canCancel: boolean; payBy: string | null; createdAt: string;
}
export interface BarView {
  open: boolean;
  menu: { id: string; name: string; price: Money; inStock: number }[];
  tab: { ordered: Money; paid: Money; due: Money; orders: { id: string; state: string; total: Money; lines: { itemId: string; name: string; qty: number }[]; createdAt: string }[] };
}
export interface CancelPreview { previewId: string; expiresAt: string; paid: Money; fee: Money; refund: Money; freeHoursReturnedMinutes: number; freeHoursExpiredMinutes: number; note: string }
export interface CancelResult { booking: Booking; refund: { state: string; refunded: Money; fee: Money } | null }
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
export interface StationMapData { startAt: string; endAt: string; closed: boolean; zones: { typeId: string; name: string; stations: { id: string; label: string; maxPlayers: number; status: 'free' | 'busy' | 'unsuitable' | 'closed' }[] }[]; counts: { free: number; busy: number; total: number } }
export interface LoyaltyPool { poolId: string; poolName: string; month: string; hoursThisMonth: number; rewardsIssuedThisMonth: number; freeHoursAvailable: number; expiresAt: string | null }
export interface Loyalty { totalAvailableMinutes: number; venues: { venue: { id: string; name: string }; availableMinutes: number; reservedMinutes: number; grants: { id: string; availableMinutes: number; expiresAt: string }[]; pools: LoyaltyPool[] }[] }
export interface LedgerItem { id: string; kind: string; minutesDelta: number; reason: string | null; createdAt: string }
export interface Memberships { venues: { venue: { id: string; name: string }; memberships: { id: string; planName: string | null; state: string; startsAt: string; endsAt: string | null; expiringToday: boolean; priceMinor: string; currency: string }[]; plans: { id: string; name: string; priceMinor: string; currency: string; validityDays: number | null; renewable: boolean; benefits: { kind: string; name: string }[] }[] }[] }

export const api = {
  requestOtp: (phone: string, mode: 'login' | 'signup') => post<{ sent: boolean; expiresInSeconds: number; resendAfterSeconds: number; devCode?: string }>('/auth/otp/request', { phone, mode }, false),
  verifyOtp: (b: { phone: string; code: string; name?: string; email?: string }) => post<{ token: string; isNewAccount: boolean; profile: Profile }>('/auth/otp/verify', b, false),
  logout: () => post<unknown>('/auth/logout'),
  me: () => get<Profile>('/me'),
  updateMe: (b: { name?: string; email?: string | null }) => patch<Profile>('/me', b),
  venues: () => get<{ items: Venue[] }>('/venues'),
  venue: (id: string) => get<VenueInfo>(`/venues/${id}`),
  stationMap: (id: string, b: { startAt: string; durationMinutes: number; players?: number; gameId?: string }) => post<StationMapData>(`/venues/${id}/map`, b),
  catalog: (id: string) => get<Catalog>(`/venues/${id}/catalog`),
  availability: (id: string, b: object) => post<{ slots: Slot[] }>(`/venues/${id}/availability`, b),
  quote: (id: string, b: object) => post<Quote>(`/venues/${id}/quotes`, b),
  /** Takes the checkout hold (replaces any earlier one of this customer). Call when the review screen opens. */
  holdQuote: (venueId: string, quoteId: string) => post<Hold>(`/venues/${venueId}/quotes/${quoteId}/hold`),
  /** Frees the hold. keepalive lets it go out while the page is closing; failures are ignored (the timer frees it anyway). */
  releaseHold: (venueId: string, quoteId: string, holdId?: string) => request<unknown>('POST', `/venues/${venueId}/quotes/${quoteId}/release-hold`, holdId ? { holdId } : {}, true, true).catch(() => undefined),
  book: (id: string, b: object) => post<Booking>(`/venues/${id}/bookings`, b),
  bookings: (scope: string, cursor?: string) => get<{ items: Booking[]; nextCursor: string | null }>(`/bookings?scope=${scope}&limit=20${cursor ? `&cursor=${cursor}` : ''}`),
  counts: () => get<{ upcoming: number; current: number; past: number }>('/bookings/counts'),
  booking: (id: string) => get<Booking>(`/bookings/${id}`),
  bar: (id: string) => get<BarView>(`/bookings/${id}/bar`),
  barOrder: (id: string, lines: { itemId: string; qty: number }[]) => post<BarView>(`/bookings/${id}/bar/orders`, { lines }),
  submitUtr: (id: string, utr: string) => post<Booking>(`/bookings/${id}/utr`, { utr }),
  cancelPreview: (id: string) => post<CancelPreview>(`/bookings/${id}/cancel-preview`),
  cancelBooking: (id: string, previewId: string, reason?: string) => post<CancelResult>(`/bookings/${id}/cancel`, { previewId, ...(reason ? { reason } : {}) }),
  loyalty: () => get<Loyalty>('/loyalty'),
  ledger: (venueId: string) => get<{ items: LedgerItem[]; nextCursor: string | null }>(`/loyalty/${venueId}/ledger?limit=30`),
  memberships: () => get<Memberships>('/memberships'),
};

import { createMockBarTransport } from "./mock/bar-mock";
import { createHttpTransport, type Transport } from "./transport";

/**
 * Bar (menu, stock, orders and the per-session tab). These routes are admin only and are called straight against the backend; the
 * responses are small and typed here rather than going through the mock-shaped client.
 */
export interface BarMoney {
  amountMinor: string;
  currency: string;
}
export interface BarItem {
  id: string;
  version: number;
  name: string;
  price: BarMoney;
  stockQty: number;
  active: boolean;
  archivedAt?: string | null;
}
export interface BarOrderLine {
  itemId: string;
  name: string;
  qty: number;
  unitPrice: BarMoney;
}
export interface BarOrder {
  id: string;
  version: number;
  bookingId: string;
  bookingReference: string | null;
  customerName: string | null;
  stationLabel: string | null;
  source: "customer" | "admin";
  state: "placed" | "served" | "cancelled";
  total: BarMoney;
  lines: BarOrderLine[];
  createdAt: string;
  servedAt: string | null;
}
export interface BarPayment {
  id: string;
  amount: BarMoney;
  method: "cash" | "upi";
  utr: string | null;
  note: string | null;
  createdAt: string;
}
export interface BarTab {
  bookingId: string;
  ordered: BarMoney;
  paid: BarMoney;
  due: BarMoney;
  orders: BarOrder[];
  payments: BarPayment[];
}

export type BarOrderState = "open" | "served" | "cancelled" | "all";

let mockBar: Transport | null = null;
/** Real HTTP, except in the local mock preview (NEXT_PUBLIC_API_MODE=mock outside production), which has no backend to call. */
function defaultTransport(): Transport {
  if (process.env.NEXT_PUBLIC_API_MODE === "mock" && (process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_BMZ_E2E === "1")) {
    return (mockBar ??= createMockBarTransport());
  }
  return createHttpTransport();
}

export function createBarApi(venueId: string, t: Transport = defaultTransport()) {
  const base = `/api/v1/admin/venues/${encodeURIComponent(venueId)}`;
  const id = encodeURIComponent;
  return {
    items: (status: "active" | "archived" | "all" = "all", signal?: AbortSignal) =>
      t.request({ method: "GET", path: `${base}/bar/items`, query: { status }, signal }) as Promise<{ items: BarItem[] }>,
    createItem: (input: { name: string; priceMinor: string; stockQty?: number }) =>
      t.request({ method: "POST", path: `${base}/bar/items`, body: input }) as Promise<BarItem>,
    updateItem: (itemId: string, input: { expectedVersion: number; name?: string; priceMinor?: string; active?: boolean }) =>
      t.request({ method: "PATCH", path: `${base}/bar/items/${id(itemId)}`, body: input }) as Promise<BarItem>,
    changeStock: (itemId: string, input: { delta: number; reason: "restock" | "adjust" }) =>
      t.request({ method: "POST", path: `${base}/bar/items/${id(itemId)}/stock`, body: input }) as Promise<BarItem>,
    deleteItem: (itemId: string, expectedVersion?: number) =>
      t.request({ method: "POST", path: `${base}/bar/items/${id(itemId)}/archive`, body: expectedVersion !== undefined ? { expectedVersion } : {} }) as Promise<BarItem>,
    orders: (state: BarOrderState = "open", signal?: AbortSignal) =>
      t.request({ method: "GET", path: `${base}/bar/orders`, query: { state }, signal }) as Promise<{ items: BarOrder[]; openCount: number }>,
    createOrder: (input: { bookingId: string; lines: { itemId: string; qty: number }[] }) =>
      t.request({ method: "POST", path: `${base}/bar/orders`, body: input }) as Promise<BarOrder>,
    serve: (orderId: string, expectedVersion: number) =>
      t.request({ method: "POST", path: `${base}/bar/orders/${id(orderId)}/serve`, body: { expectedVersion } }) as Promise<BarOrder>,
    cancel: (orderId: string, expectedVersion: number, reason?: string) =>
      t.request({ method: "POST", path: `${base}/bar/orders/${id(orderId)}/cancel`, body: { expectedVersion, ...(reason ? { reason } : {}) } }) as Promise<BarOrder>,
    tab: (bookingId: string, signal?: AbortSignal) =>
      t.request({ method: "GET", path: `${base}/bookings/${id(bookingId)}/bar`, signal }) as Promise<BarTab>,
    settle: (bookingId: string, input: { method: "cash" | "upi"; utr?: string; amountMinor?: string; note?: string }) =>
      t.request({ method: "POST", path: `${base}/bookings/${id(bookingId)}/bar/settle`, body: input }) as Promise<BarTab>,
  };
}
export type BarApi = ReturnType<typeof createBarApi>;

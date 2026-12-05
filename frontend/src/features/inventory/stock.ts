import type { Accessory, Asset, Booking, MaintenanceRecord } from "@/lib/api/schemas";

export interface StockRow {
  id: string;
  group: "Accessory" | "Asset category";
  name: string;
  total: number;
  /** null when the contract does not link this kind of stock to bookings. */
  allocated: number | null;
  /** null when the contract does not link this kind of stock to maintenance. */
  maintenance: number | null;
  available: number;
}

const overlaps = (aStart: string, aEnd: string, from: number, to: number) => new Date(aStart).getTime() < to && new Date(aEnd).getTime() > from;

/** Stock for an interval. Accessories are allocated by bookings; assets are reduced by maintenance. */
export function computeStock(args: {
  from: string;
  to: string;
  accessories: readonly Accessory[];
  categories: readonly { id: string; name: string }[];
  assets: readonly Asset[];
  bookings: readonly Booking[];
  maintenance: readonly MaintenanceRecord[];
}): StockRow[] {
  const from = new Date(args.from).getTime();
  const to = new Date(args.to).getTime();
  const rows: StockRow[] = args.accessories.map((a) => {
    const allocated = args.bookings.filter(
      (b) => b.accessoryId === a.id && ["pending_payment", "confirmed", "live", "released_attention"].includes(b.state) && overlaps(b.currentStartAt, b.currentEndAt, from, to),
    ).length;
    return { id: a.id, group: "Accessory", name: a.name, total: a.stockTotal, allocated, maintenance: null, available: Math.max(0, a.stockTotal - allocated) };
  });
  for (const c of args.categories) {
    const inCat = args.assets.filter((a) => a.categoryId === c.id);
    const ids = new Set(inCat.map((a) => a.id));
    const inMaintenance = new Set(
      args.maintenance.filter((m) => m.status === "active" && m.assetId && ids.has(m.assetId) && overlaps(m.startAt, m.endAt, from, to)).map((m) => m.assetId),
    ).size;
    rows.push({ id: c.id, group: "Asset category", name: c.name, total: inCat.length, allocated: null, maintenance: inMaintenance, available: Math.max(0, inCat.length - inMaintenance) });
  }
  return rows;
}

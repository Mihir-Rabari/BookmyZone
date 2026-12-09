"use client";

import { useState } from "react";
import { ActionError } from "@/features/bookings/action-error";
import { rupeesToMinor, minorToRupees } from "@/features/memberships/plan-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/lib/formatting";
import type { BarItem, BarTab } from "@/lib/api/bar";
import { useBookings } from "@/lib/query/hooks";
import { useBarItems, useBarMutation } from "./hooks";

/** Create or edit a menu item. The opening quantity is only asked for when creating. */
export function ItemDialog({ item, onClose }: { item: BarItem | null; onClose: () => void }) {
  const { toast } = useToast();
  const [name, setName] = useState(item?.name ?? "");
  const [price, setPrice] = useState(item ? minorToRupees(item.price.amountMinor) : "");
  const [stock, setStock] = useState("0");
  const [active, setActive] = useState(item?.active ?? true);
  const [err, setErr] = useState<string | null>(null);
  const save = useBarMutation(async (api, v: { name: string; priceMinor: string; stockQty: number; active: boolean }) =>
    item ? api.updateItem(item.id, { expectedVersion: item.version, name: v.name, priceMinor: v.priceMinor, active: v.active }) : api.createItem({ name: v.name, priceMinor: v.priceMinor, stockQty: v.stockQty }),
  );
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const priceMinor = rupeesToMinor(price);
    if (!name.trim()) return setErr("Enter a name");
    if (priceMinor === null) return setErr("Enter a price such as 120 or 99.50");
    if (!/^\d{1,6}$/.test(stock.trim())) return setErr("Enter the opening stock as a whole number");
    setErr(null);
    save.mutate({ name: name.trim(), priceMinor, stockQty: Number(stock), active }, { onSuccess: () => { toast({ title: item ? "Item saved" : "Item added", description: name.trim(), tone: "success" }); onClose(); } });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={item ? `Edit ${item.name}` : "Add a bar item"} description={item ? "Change the name or price, or take it off the menu. Use Add stock to change the quantity." : "It shows on the customer menu while it is in stock."}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <FormField label="Name" required><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></FormField>
          <FormField label="Price (₹)" required><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></FormField>
          {item ? (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> On the menu</label>
          ) : (
            <FormField label="Opening stock"><Input inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} /></FormField>
          )}
          {err ? <p role="alert" className="text-sm text-tone-danger-fg">{err}</p> : null}
          <ActionError error={save.error} />
          <DialogFooter>
            <Button icon="close" variant="secondary" onClick={onClose}>Close</Button>
            <Button icon="save" type="submit" loading={save.isPending}>{item ? "Save" : "Add item"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Add stock (restock) or correct it (adjustment, may be negative). */
export function StockDialog({ item, onClose }: { item: BarItem; onClose: () => void }) {
  const { toast } = useToast();
  const [qty, setQty] = useState("");
  const [mode, setMode] = useState<"restock" | "adjust">("restock");
  const [err, setErr] = useState<string | null>(null);
  const save = useBarMutation((api, v: { delta: number; reason: "restock" | "adjust" }) => api.changeStock(item.id, v));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(qty);
    if (!/^-?\d+$/.test(qty.trim()) || n === 0) return setErr("Enter a whole number other than 0");
    if (mode === "restock" && n < 0) return setErr("A restock adds stock. Use a correction to take stock off");
    setErr(null);
    save.mutate({ delta: n, reason: mode }, { onSuccess: (r) => { toast({ title: "Stock updated", description: `${r.name}: ${r.stockQty} in stock`, tone: "success" }); onClose(); } });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Stock for ${item.name}`} description={`${item.stockQty} in stock now.`}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <FormField label="What happened">
            <Select value={mode} onValueChange={(v) => setMode(v as "restock" | "adjust")} options={[{ value: "restock", label: "New stock arrived" }, { value: "adjust", label: "Correction (count was off, wastage)" }]} />
          </FormField>
          <FormField label={mode === "restock" ? "Quantity added" : "Change (use a minus to take off)"} required>
            <Input autoFocus inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />
          </FormField>
          {err ? <p role="alert" className="text-sm text-tone-danger-fg">{err}</p> : null}
          <ActionError error={save.error} />
          <DialogFooter>
            <Button icon="close" variant="secondary" onClick={onClose}>Close</Button>
            <Button icon="save" type="submit" loading={save.isPending}>Update stock</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Staff place an order for a live session. Pass `bookingId` to fix the session, otherwise choose one. */
export function NewOrderDialog({ bookingId, onClose }: { bookingId?: string; onClose: () => void }) {
  const { toast } = useToast();
  const items = useBarItems();
  const live = useBookings({ state: "live", limit: 50 });
  const [booking, setBooking] = useState(bookingId ?? "");
  const [qty, setQty] = useState<Record<string, number>>({});
  const menu = (items.data ?? []).filter((i) => i.active && i.stockQty > 0);
  const lines = Object.entries(qty).filter(([, n]) => n > 0).map(([itemId, n]) => ({ itemId, qty: n }));
  const total = lines.reduce((s, l) => s + BigInt(menu.find((i) => i.id === l.itemId)?.price.amountMinor ?? "0") * BigInt(l.qty), 0n);
  const save = useBarMutation((api, v: { bookingId: string; lines: { itemId: string; qty: number }[] }) => api.createOrder(v));
  const bump = (i: BarItem, d: number) => setQty((q) => ({ ...q, [i.id]: Math.max(0, Math.min(i.stockQty, (q[i.id] ?? 0) + d)) }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking || lines.length === 0) return;
    save.mutate({ bookingId: booking, lines }, { onSuccess: () => { toast({ title: "Order placed", description: "It is on the session tab and waiting to be served", tone: "success" }); onClose(); } });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="New bar order" description="Added to the tab of a live session. The customer pays the tab before the session ends.">
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          {bookingId ? null : (
            <FormField label="Session" required>
              <Select value={booking} onValueChange={setBooking} placeholder="Choose a live session"
                options={(live.data?.items ?? []).map((b) => ({ value: b.id, label: `${b.stationName}: ${b.customerName}` }))} />
            </FormField>
          )}
          {menu.length === 0 ? <p className="text-sm text-foreground-muted">Nothing is in stock. Add stock first.</p> : (
            <ul className="flex flex-col gap-2" aria-label="Menu">
              {menu.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 rounded-md border p-2 text-sm">
                  <span>{i.name} <span className="text-foreground-muted">{formatMoney(i.price)}, {i.stockQty} left</span></span>
                  <span className="flex items-center gap-2">
                    <Button iconless type="button" size="sm" variant="secondary" aria-label={`Less ${i.name}`} onClick={() => bump(i, -1)}>-</Button>
                    <span className="w-6 text-center tabular-nums" aria-label={`${i.name} quantity`}>{qty[i.id] ?? 0}</span>
                    <Button iconless type="button" size="sm" variant="secondary" aria-label={`More ${i.name}`} onClick={() => bump(i, 1)}>+</Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-sm font-medium">Total {formatMoney({ amountMinor: String(total), currency: "INR" })}</p>
          <ActionError error={save.error} />
          <DialogFooter>
            <Button icon="close" variant="secondary" onClick={onClose}>Close</Button>
            <Button icon="cart" type="submit" loading={save.isPending} disabled={!booking || lines.length === 0}>Place order</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Staff mark the bar tab paid. Cash or UPI; the UTR is always optional for staff. Defaults to everything still due. */
export function SettleDialog({ bookingId, tab, onClose }: { bookingId: string; tab: BarTab; onClose: () => void }) {
  const { toast } = useToast();
  const [method, setMethod] = useState<"cash" | "upi">("cash");
  const [utr, setUtr] = useState("");
  const [amount, setAmount] = useState(minorToRupees(tab.due.amountMinor));
  const [err, setErr] = useState<string | null>(null);
  const save = useBarMutation((api, v: { method: "cash" | "upi"; utr?: string; amountMinor: string }) => api.settle(bookingId, v));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const amountMinor = rupeesToMinor(amount);
    if (amountMinor === null || BigInt(amountMinor) <= 0n) return setErr("Enter the amount received, such as 250 or 250.50");
    if (BigInt(amountMinor) > BigInt(tab.due.amountMinor)) return setErr(`At most ${formatMoney(tab.due)} is due`);
    if (utr.trim() && !/^[A-Za-z0-9]{6,30}$/.test(utr.trim())) return setErr("A UTR is 6 to 30 letters or digits (or leave it empty)");
    setErr(null);
    save.mutate({ method, amountMinor, ...(utr.trim() ? { utr: utr.trim() } : {}) }, { onSuccess: (r) => { toast({ title: "Bar tab updated", description: r.due.amountMinor === "0" ? "Paid in full" : `${formatMoney(r.due)} still due`, tone: "success" }); onClose(); } });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Mark bar tab paid" description={`${formatMoney(tab.due)} is due for bar orders.`}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <FormField label="Paid by">
            <Select value={method} onValueChange={(v) => setMethod(v as "cash" | "upi")} options={[{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }]} />
          </FormField>
          <FormField label="Amount received (₹)" required><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
          {method === "upi" ? <FormField label="UTR (optional)" help="6 to 30 letters or digits, if you have it."><Input autoComplete="off" value={utr} onChange={(e) => setUtr(e.target.value)} /></FormField> : null}
          {err ? <p role="alert" className="text-sm text-tone-danger-fg">{err}</p> : null}
          <ActionError error={save.error} />
          <DialogFooter>
            <Button icon="close" variant="secondary" onClick={onClose}>Close</Button>
            <Button icon="collect" type="submit" loading={save.isPending}>Mark paid</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

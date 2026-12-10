import { Coffee, Minus, Plus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, type BarView } from '../lib/api';
import { inr } from '../lib/format';
import { Button, Card, ErrorNote } from './ui';

/** The bar for a live session: pick from the menu, order, and see what is due. The tab is paid at the desk before the session ends. */
export default function BarSection({ bookingId }: { bookingId: string }) {
  const [view, setView] = useState<BarView | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api.bar(bookingId).then(setView).catch((e) => setErr(errorMessage(e))), [bookingId]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 20000);
    return () => clearInterval(t);
  }, [load]);
  if (!view) return err ? <ErrorNote message={err} /> : null;
  // A finished session keeps its bar receipt, but a session with no orders has nothing to show.
  if (!view.open && view.tab.orders.filter((o) => o.state !== 'cancelled').length === 0) return null;

  const lines = Object.entries(qty).filter(([, n]) => n > 0).map(([itemId, n]) => ({ itemId, qty: n }));
  const total = lines.reduce((s, l) => s + Number(view.menu.find((i) => i.id === l.itemId)?.price.amountMinor ?? 0) * l.qty, 0);
  const bump = (id: string, max: number, d: number) => setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(max, (q[id] ?? 0) + d)) }));
  const order = async () => {
    setErr(null);
    setBusy(true);
    try {
      setView(await api.barOrder(bookingId, lines));
      setQty({});
    } catch (e) {
      setErr(errorMessage(e));
      void load();
    } finally {
      setBusy(false);
    }
  };
  const due = Number(view.tab.due.amountMinor);
  return (
    <Card>
      <div className="flex items-center gap-2"><Coffee className="h-4 w-4 text-brand-dark" /><h2 className="font-bold">Bar</h2></div>
      {view.open ? (
        view.menu.length === 0 ? <p className="mt-2 text-sm text-slate-500">Nothing is available right now.</p> : (
          <ul className="mt-2 divide-y divide-slate-100">
            {view.menu.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 py-2">
                <span className="text-sm"><b>{i.name}</b><span className="block text-xs text-slate-500">{inr(i.price)}</span></span>
                <span className="flex items-center gap-2">
                  <button type="button" aria-label={`Less ${i.name}`} onClick={() => bump(i.id, i.inStock, -1)} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100"><Minus className="h-4 w-4" /></button>
                  <span className="w-5 text-center font-bold tabular-nums">{qty[i.id] ?? 0}</span>
                  <button type="button" aria-label={`More ${i.name}`} onClick={() => bump(i.id, i.inStock, 1)} className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-white"><Plus className="h-4 w-4" /></button>
                </span>
              </li>
            ))}
          </ul>
        )
      ) : null}
      <ErrorNote message={err} />
      {view.open && lines.length > 0 && <div className="mt-3"><Button loading={busy} onClick={order}>Order for {inr(total)}</Button></div>}
      {view.tab.orders.length > 0 && (
        <div className="mt-4 border-t border-slate-100 pt-3 text-sm">
          <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-400">Your orders</p>
          {view.tab.orders.filter((o) => o.state !== 'cancelled').map((o) => (
            <div key={o.id} className="flex justify-between gap-3 py-0.5">
              <span>{o.lines.map((l) => `${l.qty} x ${l.name}`).join(', ')}<span className="ml-2 text-xs text-slate-400">{o.state === 'served' ? 'Served' : 'Being prepared'}</span></span>
              <b>{inr(o.total)}</b>
            </div>
          ))}
          <div className="mt-2 flex justify-between border-t border-slate-100 pt-2"><span className="font-bold">{due > 0 ? 'Due at the desk' : 'Bar paid'}</span><span className="font-bold">{inr(view.tab.due)}</span></div>
          {due > 0 && <p className="mt-1 text-xs text-slate-500">Pay this at the desk before your session ends.</p>}
        </div>
      )}
    </Card>
  );
}

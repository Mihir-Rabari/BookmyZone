"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Icon } from "@/design-system/icons";
import { formatMoney } from "@/lib/formatting";
import { NewOrderDialog, SettleDialog } from "./BarDialogs";
import { OrderCard } from "./BarScreen";
import { useBarTab } from "./hooks";

/** The bar tab on a booking: what was ordered, what is paid and what is due. Staff add orders and mark it paid here. */
export function BookingBarPanel({ bookingId, state }: { bookingId: string; state: string }) {
  const tab = useBarTab(bookingId, state === "live" || state === "completed");
  const [adding, setAdding] = useState(false);
  const [settling, setSettling] = useState(false);
  if (state !== "live" && state !== "completed") return null;
  if (!tab.data) return null;
  const t = tab.data;
  const due = BigInt(t.due.amountMinor) > 0n;
  if (state === "completed" && t.orders.length === 0) return null;
  return (
    <Card data-testid="bar-panel">
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-medium">Bar tab</h2>
          <div className="flex items-center gap-2">
            {due ? <Badge tone="warning">{formatMoney(t.due)} due</Badge> : t.orders.length ? <Badge tone="success">Paid</Badge> : null}
            {state === "live" ? <Button size="sm" variant="secondary" onClick={() => setAdding(true)}><Icon name="add" /> Add order</Button> : null}
            {due ? <Button size="sm" onClick={() => setSettling(true)}>Mark paid</Button> : null}
          </div>
        </div>
        {t.orders.length === 0 ? <p className="text-sm text-foreground-muted">Nothing ordered yet.</p> : (
          <>
            <p className="text-sm text-foreground-muted">Ordered {formatMoney(t.ordered)}, paid {formatMoney(t.paid)}. The session cannot end while a bar amount is due.</p>
            <ul className="grid gap-3 sm:grid-cols-2">{t.orders.map((o) => <li key={o.id}><OrderCard o={o} /></li>)}</ul>
          </>
        )}
        {adding ? <NewOrderDialog bookingId={bookingId} onClose={() => setAdding(false)} /> : null}
        {settling ? <SettleDialog bookingId={bookingId} tab={t} onClose={() => setSettling(false)} /> : null}
      </CardContent>
    </Card>
  );
}

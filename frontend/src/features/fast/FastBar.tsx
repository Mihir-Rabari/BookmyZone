"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { NewOrderDialog } from "@/features/bar/BarDialogs";
import { OrderCard } from "@/features/bar/BarScreen";
import { useBarOrders } from "@/features/bar/hooks";

/** Orders waiting to be served; they refresh every 15 seconds. */
export function FastBar() {
  const orders = useBarOrders("open");
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-page-title">Bar</h1>
        <Button icon="add" size="lg" onClick={() => setAdding(true)}>New order</Button>
      </div>
      {orders.isPending ? (
        <LoadingState label="Loading orders" rows={3} />
      ) : orders.error ? (
        <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />
      ) : orders.data.items.length === 0 ? (
        <EmptyState icon="success" title="No orders waiting" description="New customer orders show up here by themselves." />
      ) : (
        <ul aria-label="Open bar orders" className="flex flex-col gap-3">
          {orders.data.items.map((o) => <li key={o.id}><OrderCard o={o} /></li>)}
        </ul>
      )}
      {adding ? <NewOrderDialog onClose={() => setAdding(false)} /> : null}
    </>
  );
}

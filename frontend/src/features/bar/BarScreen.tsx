"use client";

import { useState } from "react";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from "@/components/ui/states";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { ActionError } from "@/features/bookings/action-error";
import { useSession, useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import type { BarItem, BarOrder } from "@/lib/api/bar";
import { ItemDialog, NewOrderDialog, StockDialog } from "./BarDialogs";
import { useBarItems, useBarMutation, useBarOrders } from "./hooks";

export function OrderCard({ o }: { o: BarOrder }) {
  const venue = useVenue();
  const { toast } = useToast();
  const serve = useBarMutation((api, v: BarOrder) => api.serve(v.id, v.version));
  const cancel = useBarMutation((api, v: BarOrder) => api.cancel(v.id, v.version, "Cancelled from the bar screen"));
  return (
    <Card className="flex flex-col gap-2 p-4" data-testid={`bar-order-${o.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-medium">{o.stationLabel ?? "Station"}: {o.customerName ?? "Customer"}</h3>
          <p className="text-xs text-foreground-muted">{formatInstant(o.createdAt, venue.timezone, { timeStyle: "short" })}, {o.source === "customer" ? "ordered in the app" : "added by staff"}</p>
        </div>
        <Badge tone={o.state === "placed" ? "warning" : o.state === "served" ? "success" : "neutral"}>{o.state === "placed" ? "To serve" : o.state === "served" ? "Served" : "Cancelled"}</Badge>
      </div>
      <ul className="text-sm">
        {o.lines.map((l) => <li key={l.itemId}>{l.qty} x {l.name}</li>)}
      </ul>
      <p className="text-sm font-medium">{formatMoney(o.total)}</p>
      <ActionError error={serve.error ?? cancel.error} />
      {o.state === "placed" ? (
        <div className="flex gap-2">
          <Button icon="check" size="sm" loading={serve.isPending} onClick={() => serve.mutate(o, { onSuccess: () => toast({ title: "Served", description: o.customerName ?? "", tone: "success" }) })}>Serve</Button>
          <Button icon="close" size="sm" variant="secondary" loading={cancel.isPending} onClick={() => cancel.mutate(o)}>Cancel order</Button>
        </div>
      ) : null}
    </Card>
  );
}

function OrdersPanel() {
  const orders = useBarOrders("open");
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button icon="add" onClick={() => setAdding(true)}>New order</Button>
      </div>
      {orders.isPending ? <LoadingState label="Loading orders" rows={3} /> : orders.error ? <ErrorState error={orders.error} onRetry={() => void orders.refetch()} /> : orders.data.items.length === 0 ? (
        <EmptyState icon="success" title="No orders waiting" description="Orders from customers in the app and orders you add show here until they are served." />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label="Open bar orders">
          {orders.data.items.map((o) => <li key={o.id}><OrderCard o={o} /></li>)}
        </ul>
      )}
      {adding ? <NewOrderDialog onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

function MenuPanel() {
  const { toast } = useToast();
  const items = useBarItems();
  const [editing, setEditing] = useState<BarItem | "new" | null>(null);
  const [stocking, setStocking] = useState<BarItem | null>(null);
  const [deleting, setDeleting] = useState<BarItem | null>(null);
  const remove = useBarMutation((api, item: BarItem) => api.deleteItem(item.id, item.version));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button icon="add" onClick={() => setEditing("new")}>Add item</Button>
      </div>
      {items.isPending ? <LoadingState label="Loading the menu" rows={3} /> : items.error ? <ErrorState error={items.error} onRetry={() => void items.refetch()} /> : items.data.length === 0 ? (
        <EmptyState icon="inventory" title="The menu is empty" description="Add what the bar sells. Customers see items that are in stock." />
      ) : (
        <Table aria-label="Bar menu">
          <TableHeader>
            <TableRow><TableHead>Item</TableHead><TableHead>Price</TableHead><TableHead>In stock</TableHead><TableHead>Menu</TableHead><TableHead>Actions</TableHead></TableRow>
          </TableHeader>
          <TableBody>
            {items.data.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="font-medium">{i.name}</TableCell>
                <TableCell>{formatMoney(i.price)}</TableCell>
                <TableCell className="tabular-nums">{i.stockQty === 0 ? <Badge tone="danger">Out of stock</Badge> : i.stockQty}</TableCell>
                <TableCell>{i.active ? "On" : "Off"}</TableCell>
                <TableCell>
                  <div className="flex gap-2">
                    <Button icon="add" size="sm" onClick={() => setStocking(i)} aria-label={`Add stock for ${i.name}`}>Add stock</Button>
                    <Button icon="edit" size="sm" variant="secondary" onClick={() => setEditing(i)} aria-label={`Edit ${i.name}`}>Edit</Button>
                    <Button icon="delete" size="sm" variant="destructive" onClick={() => { remove.reset(); setDeleting(i); }} aria-label={`Delete ${i.name}`}>Delete</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {editing ? <ItemDialog item={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
      {stocking ? <StockDialog item={stocking} onClose={() => setStocking(null)} /> : null}
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(o) => {
          if (!o) {
            remove.reset();
            setDeleting(null);
          }
        }}
        title={deleting ? `Delete ${deleting.name}?` : "Delete bar item?"}
        description="This removes the item from the menu. Past orders that included it stay unchanged."
        confirmLabel="Delete"
        confirmIcon="delete"
        destructive
        loading={remove.isPending}
        onConfirm={() => {
          if (!deleting) return;
          const target = deleting;
          remove.mutate(target, {
            onSuccess: () => {
              toast({ title: "Item deleted", description: target.name, tone: "success" });
              setDeleting(null);
            },
          });
        }}
      >
        <ActionError error={remove.error} />
      </ConfirmDialog>
    </div>
  );
}

export function BarScreen() {
  const { can } = useSession();
  const orders = useBarOrders("open");
  if (!can("operations.manage")) return <ScreenFrame path="/bar"><ForbiddenState /></ScreenFrame>;
  const open = orders.data?.openCount ?? 0;
  return (
    <ScreenFrame path="/bar">
      <Tabs defaultValue="orders">
        <TabsList aria-label="Bar sections">
          <TabsTrigger value="orders">Orders{open ? ` (${open})` : ""}</TabsTrigger>
          <TabsTrigger value="menu">Menu and stock</TabsTrigger>
        </TabsList>
        <TabsContent value="orders" className="pt-4"><OrdersPanel /></TabsContent>
        <TabsContent value="menu" className="pt-4"><MenuPanel /></TabsContent>
      </Tabs>
    </ScreenFrame>
  );
}

"use client";

import { useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BarChartCard, LineChartCard } from "@/components/ui/chart";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable } from "@/components/ui/data-table";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { DetailPanel } from "@/components/ui/detail-panel";
import { FilterBar } from "@/components/ui/filter-bar";
import { FormField } from "@/components/ui/form-field";
import { Input, Textarea } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { Select } from "@/components/ui/select";
import { StatCard } from "@/components/ui/stat-card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import { Icon, iconRegistry, type IconName } from "@/design-system/icons";
import { STATUS_MAP, type StatusKind } from "@/design-system/patterns/status";
import { ThemeToggle } from "@/design-system/theme/theme-toggle";
import { formatMoney, money } from "@/lib/formatting";

const rows = [
  { id: "1", name: "Console 1", status: "live" },
  { id: "2", name: "PC 1", status: "confirmed" },
];
const series = [
  { day: "Mon", revenue: 4200, bookings: 12 },
  { day: "Tue", revenue: 5100, bookings: 15 },
  { day: "Wed", revenue: 3900, bookings: 11 },
];

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section aria-labelledby={`s-${title}`} className="flex flex-col gap-3">
    <h2 id={`s-${title}`} className="text-lg font-semibold">{title}</h2>
    <div className="flex flex-wrap items-start gap-3">{children}</div>
  </section>
);

export function Showcase() {
  const [date, setDate] = useState("");
  const [sel, setSel] = useState("a");
  const [panel, setPanel] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { toast } = useToast();
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 p-6">
      <PageHeader title="Component showcase" description="Development reference for every shared component and variant, in both themes." actions={<ThemeToggle />} />

      <Section title="Buttons">
        <Button>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="destructive">Destructive</Button>
        <Button variant="link">Link</Button>
        <Button loading>Saving</Button>
        <Button disabled>Disabled</Button>
        <Button size="sm">Small</Button>
        <Button size="lg">Large</Button>
        <Button size="icon" aria-label="Add"><Icon name="add" /></Button>
      </Section>

      <Section title="Icons">
        {(Object.keys(iconRegistry) as IconName[]).slice(0, 12).map((n) => (
          <span key={n} className="flex flex-col items-center gap-1 text-xs"><Icon name={n} size="metric" />{n}</span>
        ))}
      </Section>

      <Section title="Status badges">
        {(Object.keys(STATUS_MAP) as StatusKind[]).flatMap((k) =>
          Object.keys(STATUS_MAP[k]).map((v) => <StatusBadge key={`${k}-${v}`} kind={k} value={v} />),
        )}
        <Badge>Neutral</Badge>
      </Section>

      <Section title="Form controls">
        <div className="grid w-full max-w-md gap-4">
          <FormField label="Name" help="Shown to administrators only"><Input placeholder="Console 1" /></FormField>
          <FormField label="With error" error="This field is required"><Input /></FormField>
          <FormField label="Notes"><Textarea /></FormField>
          <FormField label="Select">
            <Select value={sel} onValueChange={setSel} options={[{ value: "a", label: "Option A" }, { value: "b", label: "Option B" }]} />
          </FormField>
          <FormField label="Date"><DatePicker value={date} onChange={setDate} /></FormField>
          <label className="flex items-center gap-2"><Checkbox aria-label="Accept" /> Checkbox</label>
          <label className="flex items-center gap-2"><Switch aria-label="Enabled" /> Switch</label>
        </div>
      </Section>

      <Section title="Overlays">
        <Dialog>
          <DialogTrigger asChild><Button variant="secondary">Dialog</Button></DialogTrigger>
          <DialogContent title="Dialog title" description="Focus is trapped and restored on close.">
            <Input aria-label="Example input" />
          </DialogContent>
        </Dialog>
        <Button variant="secondary" onClick={() => setPanel(true)}>Detail panel</Button>
        <DetailPanel open={panel} onOpenChange={setPanel} title="Detail panel" description="Deep-linkable side sheet"><p>Details</p></DetailPanel>
        <AlertDialog>
          <AlertDialogTrigger asChild><Button variant="destructive">Alert dialog</Button></AlertDialogTrigger>
          <AlertDialogContent title="Archive this item?" description="You can restore it later." confirmLabel="Archive" confirmVariant="destructive" onConfirm={() => undefined} />
        </AlertDialog>
        <Button variant="secondary" onClick={() => setConfirm(true)}>Confirm with reason</Button>
        <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Cancel booking?" description="A reason is recorded in the audit log." confirmLabel="Cancel booking" destructive requireReason onConfirm={() => setConfirm(false)} />
        <Tooltip content="Helpful hint"><Button variant="secondary">Tooltip</Button></Tooltip>
        <Button variant="secondary" onClick={() => toast({ title: "Saved", description: "Toast example", tone: "success" })}>Toast</Button>
      </Section>

      <Section title="Tabs">
        <Tabs defaultValue="one" className="w-full">
          <TabsList><TabsTrigger value="one">One</TabsTrigger><TabsTrigger value="two">Two</TabsTrigger></TabsList>
          <TabsContent value="one" className="pt-3">First tab</TabsContent>
          <TabsContent value="two" className="pt-3">Second tab</TabsContent>
        </Tabs>
      </Section>

      <Section title="Cards and filters">
        <StatCard label="Revenue" value={formatMoney(money(1250000))} hint="Today" icon="payments" />
        <StatCard label="Loading" value="" loading />
        <FilterBar onReset={() => undefined}><Input aria-label="Search" placeholder="Search" className="w-48" /></FilterBar>
      </Section>

      <Section title="Table">
        <div className="w-full">
          <DataTable
            caption="Example stations"
            data={rows}
            getRowId={(r) => r.id}
            columns={[
              { accessorKey: "name", header: "Name" },
              { accessorKey: "status", header: "Status", enableSorting: false, cell: ({ row }) => <StatusBadge kind="booking" value={row.original.status} /> },
            ]}
            pagination={{ hasNext: true, hasPrevious: false, onNext: () => undefined, onPrevious: () => undefined }}
          />
        </div>
      </Section>

      <Section title="Charts">
        <div className="grid w-full gap-4 md:grid-cols-2">
          <BarChartCard title="Revenue by day" description="Revenue for three days" data={series} xKey="day" series={[{ key: "revenue", label: "Revenue" }]} />
          <LineChartCard title="Bookings by day" description="Bookings for three days" data={series} xKey="day" series={[{ key: "bookings", label: "Bookings" }]} />
        </div>
      </Section>

      <Section title="States">
        <div className="grid w-full gap-4 md:grid-cols-3">
          <EmptyState title="No bookings" description="Create one to get started." />
          <ErrorState error={new ApiError({ status: 503, code: "DEPENDENCY_UNAVAILABLE", message: "x", correlationId: "demo-123" })} onRetry={() => undefined} />
          <LoadingState />
        </div>
      </Section>
    </main>
  );
}

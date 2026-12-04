"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { ErrorState, ForbiddenState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiError } from "@/lib/api";
import { useSession, useVenue, useVenueId } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import type { PaymentMethod, Quote } from "@/lib/api/schemas";
import { useApi, useBooking, useResourceList, useVenueMutation } from "@/lib/query/hooks";
import { CustomerDuesPanel } from "@/features/documents/DuesPanel";
import { useCustomerRewards } from "@/features/customers/hooks";
import { QuoteBenefits } from "./QuoteBenefits";
import { parseRewardMinutes } from "@/features/loyalty/reward-rules";
import { useCustomerDues } from "@/features/documents/hooks";
import { parseMajorToMinor } from "@/features/payments/lib";
import { ActionError } from "./action-error";
import { HoldCountdown } from "./HoldCountdown";
import { useExpired } from "./use-expired";
import { defaultStartIso, isoToZonedLocal, zonedLocalToIso } from "./time";

export const WIZARD_STEPS = ["Customer", "Station", "Players", "Game", "Accessory", "Date, time and duration", "Quote", "Payment"] as const;
const NONE = "none";
/** The backend default for online and admin phone bookings: a start must be at least this far ahead (walk-ins are exempt). */
const DEFAULT_LEAD_MINUTES = 10;

const schema = z.object({
  customerId: z.string().min(1, "Choose a customer"),
  stationId: z.string().min(1, "Choose a station"),
  players: z.coerce.number({ message: "Enter the number of players" }).int("Use a whole number").min(1, "At least 1 player"),
  gameId: z.string().min(1, "Choose a game"),
  accessoryId: z.string(),
  start: z.string().min(1, "Choose a start date and time"),
  walkIn: z.boolean(),
  duration: z.coerce.number({ message: "Enter the duration in minutes" }).int("Use whole minutes").min(15, "At least 15 minutes").max(720, "At most 12 hours"),
  paymentMethod: z.enum(["cash", "upi", "razorpay"], { message: "Choose a payment method" }),
  /** Blank means pay the full total now. Otherwise a part payment, and the rest stays as a due. */
  paidNow: z.string(),
  /** Reward minutes to apply to the quote. Blank means none. The server decides what is eligible. */
  rewardMinutes: z.string().refine((x) => parseRewardMinutes(x).error === undefined, "Use whole minutes, at least 1"),
});

/** Returns the part payment in minor units, null for the full total, or an error message. */
export function checkPaidNow(input: string, totalMinor: string): { minor: string | null; error?: string } {
  if (input.trim() === "") return { minor: null };
  const minor = parseMajorToMinor(input);
  if (!minor) return { minor: null, error: "Enter an amount greater than zero, with at most 2 decimals" };
  if (BigInt(minor) > BigInt(totalMinor)) return { minor: null, error: "Cannot exceed the total to pay" };
  return { minor: BigInt(minor) === BigInt(totalMinor) ? null : minor };
}

function paidPreview(input: string, quote: Quote): string | null {
  const r = checkPaidNow(input, quote.total.amountMinor);
  if (r.error || !r.minor) return null;
  return formatMoney({ amountMinor: String(BigInt(quote.total.amountMinor) - BigInt(r.minor)), currency: quote.total.currency });
}

function WizardDues({ customerId }: { customerId: string }) {
  const dues = useCustomerDues(customerId, { limit: 20 });
  return <CustomerDuesPanel query={dues} />;
}
type Values = z.input<typeof schema>;
type Out = z.output<typeof schema>;

const STEP_FIELDS: (keyof Values)[][] = [["customerId"], ["stationId"], ["players"], ["gameId"], ["accessoryId"], ["start", "duration"], ["rewardMinutes"], ["paymentMethod"]];

export function BookingWizardScreen() {
  const { can } = useSession();
  if (!can("operations.manage")) {
    return (
      <ScreenFrame path="/bookings" title="New booking">
        <ForbiddenState />
      </ScreenFrame>
    );
  }
  return (
    <ScreenFrame
      path="/bookings"
      title="New booking"
      description="Admin walk-in or phone booking. Price and availability always come from the server."
      actions={
        <Link href="/bookings" className={buttonVariants({ variant: "secondary" })}>
          Back to bookings
        </Link>
      }
    >
      <Wizard />
    </ScreenFrame>
  );
}

function Wizard() {
  const api = useApi();
  const venueId = useVenueId();
  const venue = useVenue();
  const [step, setStep] = useState(0);
  const [customerQuery, setCustomerQuery] = useState("");
  const [stepError, setStepError] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);

  const customers = useResourceList("customers", { q: customerQuery || undefined, limit: 50 });
  const stations = useResourceList("stations", { limit: 100 });
  const games = useResourceList("games", { limit: 100 });
  const accessories = useResourceList("accessories", { limit: 100 });

  const form = useForm<Values, unknown, Out>({
    resolver: zodResolver(schema),
    defaultValues: { customerId: "", stationId: "", players: 1, gameId: "", accessoryId: NONE, start: isoToZonedLocal(defaultStartIso(DEFAULT_LEAD_MINUTES), venue.timezone), walkIn: false, duration: 60, paymentMethod: "cash", paidNow: "", rewardMinutes: "" },
  });
  const v = useWatch({ control: form.control }) as Values;
  const { errors } = form.formState;

  const rewards = useCustomerRewards(v.customerId || undefined);
  const station = stations.data?.items.find((s) => s.id === v.stationId);
  const stationOptions = (stations.data?.items ?? []).filter((s) => s.status === "active");
  const compatibleGames = (games.data?.items ?? []).filter((g) => g.status === "active" && (!station || g.compatibleStationTypeIds.includes(station.stationTypeId)));
  const compatibleAccessories = (accessories.data?.items ?? []).filter((a) => a.status === "active" && (!station || !a.compatibleStationTypeIds || a.compatibleStationTypeIds.includes(station.stationTypeId)));
  const startIso = zonedLocalToIso(v.start, venue.timezone);

  const availability = useMutation({
    mutationFn: () =>
      api.availability.search(venueId, {
        stationId: v.stationId,
        players: Number(v.players),
        gameId: v.gameId,
        accessoryId: v.accessoryId === NONE ? undefined : v.accessoryId,
        from: startIso!,
        to: new Date(new Date(startIso!).getTime() + Number(v.duration) * 60_000).toISOString(),
        durationMinutes: Number(v.duration),
      }),
  });
  const quoteMutation = useMutation({
    mutationFn: () =>
      api.quotes.create(venueId, {
        customerId: v.customerId,
        stationId: v.stationId,
        players: Number(v.players),
        gameId: v.gameId,
        accessoryId: v.accessoryId === NONE ? undefined : v.accessoryId,
        startAt: startIso!,
        durationMinutes: Number(v.duration),
        ...(parseRewardMinutes(v.rewardMinutes ?? "").minutes ? { rewardSelection: String(parseRewardMinutes(v.rewardMinutes ?? "").minutes) } : {}),
        ...(v.walkIn ? { walkIn: true } : {}),
      }),
    onSuccess: setQuote,
  });
  const create = useVenueMutation({
    intent: "booking.create",
    mutationFn: (c, vars: { quote: Quote; paymentMethod: PaymentMethod; walkIn: boolean; paidNowMinor: string | null }) =>
      c.api.bookings.create(c.venueId, { quoteId: vars.quote.quoteId, paymentMethod: vars.paymentMethod, expectedQuoteTotal: vars.quote.total, ...(vars.paidNowMinor ? { amountPaidMinor: vars.paidNowMinor } : {}), ...(vars.walkIn ? { walkIn: true } : {}) }, { idempotencyKey: c.idempotencyKey }),
  });

  const goTo = (n: number) => {
    setStepError(null);
    setStep(n);
  };

  const next = async () => {
    setStepError(null);
    const fields = STEP_FIELDS[step];
    if (fields.length && !(await form.trigger(fields))) return;
    if (step === 2 && station && Number(v.players) > station.capacity) {
      form.setError("players", { message: `${station.name} fits at most ${station.capacity} players` });
      return;
    }
    if (step === 5) {
      if (!startIso) return form.setError("start", { message: "Enter a valid date and time" });
      try {
        const r = await availability.mutateAsync();
        const slot = r.slots.find((s) => s.stationId === v.stationId);
        if (!slot || slot.availability !== "full") {
          setStepError(`${station?.name ?? "The station"} is not free for the full ${String(v.duration)} minutes at that time. Choose another time or station.`);
          return;
        }
      } catch {
        return;
      }
    }
    if (step === 5) {
      setQuote(null);
      quoteMutation.mutate();
    }
    goTo(step + 1);
  };

  const quoteExpired = useExpired(quote?.expiresAt);
  const result = create.data;
  const created = useBooking(result?.booking.id);
  const liveState = created.data?.booking.state ?? result?.booking.state;

  const confirm = form.handleSubmit((values) => {
    if (!quote) return;
    const paid = values.paymentMethod === "cash" ? checkPaidNow(values.paidNow, quote.total.amountMinor) : values.paidNow.trim() === "" ? { minor: null } : { minor: null, error: "A part payment is for cash only. Choose Cash or leave this empty" };
    if (paid.error) {
      form.setError("paidNow", { message: paid.error });
      return;
    }
    create.mutate({ quote, paymentMethod: values.paymentMethod, walkIn: values.walkIn, paidNowMinor: paid.minor });
  });

  if (result) {
    return (
      <Card>
        <CardContent className="flex flex-col gap-4 p-6">
          <h2 className="text-lg font-semibold">Booking created</h2>
          <div className="flex items-center gap-2 text-sm">
            Status: {liveState ? <StatusBadge kind="booking" value={liveState} /> : null}
          </div>
          {liveState === "pending_payment" && result.hold ? (
            <>
              <HoldCountdown expiresAt={result.hold.expiresAt} onExpired={() => void created.refetch()} />
              <p className="text-sm text-foreground-muted">Waiting for the payment provider. This page does not confirm the booking; the status above comes from the server.</p>
              <Button variant="secondary" className="self-start" onClick={() => void created.refetch()} loading={created.isFetching}>
                Refresh status
              </Button>
            </>
          ) : null}
          {liveState === "expired" ? <p role="alert" className="text-sm text-tone-danger-fg">The hold expired and the booking was not confirmed.</p> : null}
          <Link className={buttonVariants({ variant: "secondary" }) + " self-start"} href={`/bookings/${result.booking.id}`}>
            Open booking
          </Link>
        </CardContent>
      </Card>
    );
  }

  const bookingConflict = create.error instanceof ApiError && ["STATION_CONFLICT", "REWARD_BALANCE_CONFLICT", "HOLD_EXPIRED"].includes(create.error.code);

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-wrap gap-2 text-sm" aria-label="Booking steps">
        {WIZARD_STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined} className={`rounded-full border px-3 py-1 ${i === step ? "border-primary font-semibold" : i < step ? "text-foreground-muted" : "text-foreground-subtle"}`}>
            {i + 1}. {label}
          </li>
        ))}
      </ol>
      <Card>
        <CardContent className="flex max-w-xl flex-col gap-4 p-6">
          <h2 className="text-lg font-semibold">
            Step {step + 1} of {WIZARD_STEPS.length}: {WIZARD_STEPS[step]}
          </h2>

          {step === 0 ? (
            <>
              <FormField label="Find customer" help="Search by name, phone or UID.">
                <Input value={customerQuery} onChange={(e) => setCustomerQuery(e.target.value)} />
              </FormField>
              <Controller
                control={form.control}
                name="customerId"
                render={({ field }) => (
                  <FormField label="Customer" error={errors.customerId?.message} required>
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      placeholder={customers.isPending ? "Loading customers" : "Choose a customer"}
                      options={(customers.data?.items ?? []).filter((c) => c.status === "active").map((c) => ({ value: c.id, label: `${c.name} (${c.phone})` }))}
                    />
                  </FormField>
                )}
              />
              {customers.error ? <ErrorState error={customers.error} onRetry={() => void customers.refetch()} /> : null}
              {customers.data && customers.data.items.length === 0 ? <p className="text-sm text-foreground-muted">No customers match. Create the customer first on the Customers screen.</p> : null}
            </>
          ) : null}

          {step === 1 ? (
            <Controller
              control={form.control}
              name="stationId"
              render={({ field }) => (
                <FormField label="Station" error={errors.stationId?.message} required>
                  <Select
                    value={field.value}
                    onValueChange={(val) => {
                      field.onChange(val);
                      form.setValue("gameId", "");
                    }}
                    placeholder={stations.isPending ? "Loading stations" : "Choose a station"}
                    options={stationOptions.map((s) => ({ value: s.id, label: `${s.name} (up to ${s.capacity} players)${s.online ? "" : ", offline"}`, disabled: !s.online }))}
                  />
                </FormField>
              )}
            />
          ) : null}

          {step === 2 ? (
            <FormField label="Number of players" error={errors.players?.message} help={station ? `${station.name} fits up to ${station.capacity} players.` : undefined} required>
              <Input type="number" inputMode="numeric" min={1} {...form.register("players")} />
            </FormField>
          ) : null}

          {step === 3 ? (
            <Controller
              control={form.control}
              name="gameId"
              render={({ field }) => (
                <FormField label="Game" error={errors.gameId?.message} help="Only games compatible with the selected station are listed." required>
                  <Select value={field.value} onValueChange={field.onChange} placeholder="Choose a game" options={compatibleGames.map((g) => ({ value: g.id, label: g.name }))} />
                </FormField>
              )}
            />
          ) : null}

          {step === 4 ? (
            <Controller
              control={form.control}
              name="accessoryId"
              render={({ field }) => (
                <FormField label="Accessory (at most one unit)" error={errors.accessoryId?.message}>
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    options={[{ value: NONE, label: "No accessory" }, ...compatibleAccessories.map((a) => ({ value: a.id, label: a.name }))]}
                  />
                </FormField>
              )}
            />
          ) : null}

          {step === 5 ? (
            <>
              <FormField label="Start" error={errors.start?.message} help={`Venue time (${venue.timezone}).`} required>
                <Input type="datetime-local" {...form.register("start")} />
              </FormField>
              <Controller
                control={form.control}
                name="walkIn"
                render={({ field }) => (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="f-walkIn"
                        checked={Boolean(field.value)}
                        onCheckedChange={(c) => {
                          field.onChange(c === true);
                          if (c === true) form.setValue("start", isoToZonedLocal(new Date().toISOString(), venue.timezone));
                        }}
                      />
                      <Label htmlFor="f-walkIn">Walk-in, starts now</Label>
                    </div>
                    <p className="text-xs text-foreground-muted">A walk-in can start right now. Other bookings must start on the booking grid, with the minimum notice set in Settings.</p>
                  </div>
                )}
              />
              <FormField label="Duration (minutes)" error={errors.duration?.message} help="The full reserved duration is priced and held." required>
                <Input type="number" inputMode="numeric" min={15} step={15} {...form.register("duration")} />
              </FormField>
              <ActionError error={availability.error} />
            </>
          ) : null}

          {step === 6 ? (
            <>
              <FormField
                label="Reward minutes to use"
                error={errors.rewardMinutes?.message}
                help={rewards.data ? `Available: ${rewards.data.availableMinutes} min. Leave blank to use none. The server applies them earliest-expiring first and shows the result in the quote.` : "Leave blank to use none. The server shows the result in the quote."}
              >
                <Input type="number" inputMode="numeric" min={1} step={1} {...form.register("rewardMinutes")} />
              </FormField>
              {quoteMutation.isPending ? <p role="status">Getting the price from the server</p> : null}
              <ActionError error={quoteMutation.error} />
              {quote ? (
                <div className="flex flex-col gap-2" aria-label="Itemized quote" role="group">
                  <ul className="flex flex-col gap-1 text-sm">
                    {quote.lines.map((l) => (
                      <li key={l.label} className="flex justify-between gap-4">
                        <span>{l.label}</span>
                        <span>{formatMoney(l.amount)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="flex justify-between border-t pt-2 font-semibold">
                    <span>Total</span>
                    <span>{formatMoney(quote.total)}</span>
                  </p>
                  {quote.eligibleBenefits.length ? <p className="text-sm">Benefits applied: {quote.eligibleBenefits.join(", ")}</p> : null}
                  <QuoteBenefits quote={quote} rewardRequested={Boolean(parseRewardMinutes(v.rewardMinutes ?? "").minutes)} />
                  <p className="text-xs text-foreground-muted">
                    {station?.name}, {formatInstant(startIso ?? "", venue.timezone)}, {String(v.duration)} min. Quote valid until {formatInstant(quote.expiresAt, venue.timezone, { timeStyle: "short" })}.
                  </p>
                  {quoteExpired ? <p role="alert" className="text-sm text-tone-danger-fg">This quote expired. Request a new one.</p> : null}
                </div>
              ) : null}
              <Button variant="secondary" className="self-start" loading={quoteMutation.isPending} onClick={() => quoteMutation.mutate()}>
                Refresh quote
              </Button>
            </>
          ) : null}

          {step === 7 ? (
            <form onSubmit={confirm} noValidate className="flex flex-col gap-4">
              <Controller
                control={form.control}
                name="paymentMethod"
                render={({ field }) => (
                  <FormField label="Payment method" error={errors.paymentMethod?.message} required>
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      options={[
                        { value: "cash", label: "Cash" },
                        { value: "upi", label: "UPI" },
                        { value: "razorpay", label: "Razorpay (payment hold of 10 minutes)" },
                      ]}
                    />
                  </FormField>
                )}
              />
              {quote ? <p className="text-sm">Total to pay: <strong>{formatMoney(quote.total)}</strong></p> : null}
              <FormField label="Amount to pay now" error={errors.paidNow?.message} help="Leave empty to pay the full total. A smaller amount is a part payment, and the rest is tracked as a due for this customer.">
                <Input inputMode="decimal" autoComplete="off" {...form.register("paidNow")} />
              </FormField>
              {quote && paidPreview(v.paidNow, quote) ? <p className="text-sm" data-testid="remaining-due">Remaining due after this payment: <strong>{paidPreview(v.paidNow, quote)}</strong></p> : null}
              {v.customerId ? <WizardDues customerId={v.customerId} /> : null}
              <ActionError error={create.error} />
              {bookingConflict ? (
                <Button variant="secondary" className="self-start" onClick={() => goTo(5)}>
                  Choose another time
                </Button>
              ) : null}
              <Button type="submit" className="self-start" loading={create.isPending} disabled={!quote || quoteExpired}>
                Confirm booking
              </Button>
            </form>
          ) : null}

          {stepError ? (
            <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
              {stepError}
            </p>
          ) : null}

          <div className="flex gap-2">
            <Button variant="secondary" disabled={step === 0} onClick={() => goTo(step - 1)}>
              Back
            </Button>
            {step < WIZARD_STEPS.length - 1 ? (
              <Button onClick={() => void next()} loading={availability.isPending} disabled={step === 6 && (!quote || quoteExpired)}>
                Next
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

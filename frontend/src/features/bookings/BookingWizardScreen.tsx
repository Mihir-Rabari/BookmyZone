"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { ScreenFrame } from "@/components/layout/screen-frame";
import { Button, buttonVariants } from "@/components/ui/button";
import { Icon } from "@/design-system/icons";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ErrorState, ForbiddenState } from "@/components/ui/states";
import { StatusBadge } from "@/components/ui/status-badge";
import { ApiError } from "@/lib/api";
import { useSession, useVenue, useVenueId } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import type { Customer, PaymentMethod, Quote } from "@/lib/api/schemas";
import { useApi, useBooking, useConfig, useResourceList, useVenueMutation } from "@/lib/query/hooks";
import { CustomerDuesPanel } from "@/features/documents/DuesPanel";
import { CustomerFormDialog } from "@/features/customers/CustomerFormDialog";
import { useCustomerRewards } from "@/features/customers/hooks";
import { QuoteBenefits } from "./QuoteBenefits";
import { parseRewardMinutes } from "@/features/loyalty/reward-rules";
import { useCustomerDues } from "@/features/documents/hooks";
import { parseMajorToMinorAllowZero } from "@/features/payments/lib";
import { ActionError } from "./action-error";
import { ConfirmPaymentDialog } from "./ConfirmPaymentDialog";
import { HoldCountdown } from "./HoldCountdown";
import { useToast } from "@/components/ui/toast";
import { useBookingMutations, useFreeStations, useFreeStationsForAccessories, usePaymentMethods } from "./hooks";
import { useExpired } from "./use-expired";
import { isoToZonedLocal, zonedLocalToIso } from "./time";
import { fitsStation, gameAcceptsAccessory } from "@/lib/compat";

/** Two pages: pick the customer, then everything else on one page. */
/**
 * The game step's explicit "Other / switch during session" choice. It satisfies the venue's require-game rule, is priced at the plain station rate
 * and is sent as `gameChoice: "other"` (no gameId).
 * Staff switch a running session to another game (or to Other) with the Change game action, see ChangeGameDialog.
 */
export const OTHER_GAME = "other";
export const OTHER_GAME_LABEL = "Other / switch during session";

export const WIZARD_STEPS = ["Customer", "Station, game and payment"] as const;
const NONE = "none";
const METHOD_LABEL: Record<PaymentMethod, string> = { cash: "Cash", upi: "UPI", razorpay: "Razorpay link" };

const schema = z.object({
  customerId: z.string().min(1, "Choose a customer"),
  /** A single station, or empty while a bundle is chosen. */
  stationId: z.string(),
  bundleId: z.string(),
  players: z.coerce.number({ message: "Enter the number of players" }).int("Use a whole number").min(1, "At least 1 player"),
  gameId: z.string().min(1, "Choose a game"),
  accessoryIds: z.array(z.string()),
  start: z.string().min(1, "Choose a start date and time"),
  walkIn: z.boolean(),
  duration: z.coerce.number({ message: "Enter the duration in minutes" }).int("Use whole minutes").min(15, "At least 15 minutes").max(720, "At most 12 hours"),
  paymentMethod: z.enum(["cash", "upi", "razorpay"], { message: "Choose a payment method" }),
  /** Blank means pay the full total now. Otherwise a part payment, and the rest stays as a due. */
  paidNow: z.string(),
  /** UPI only: the bank reference read off the transfer. Required for a walk-in (confirmed at once), optional for an advance booking. */
  utr: z.string(),
  /** Reward minutes to apply to the quote. Blank means none. The server decides what is eligible. */
  rewardMinutes: z.string().refine((x) => parseRewardMinutes(x).error === undefined, "Use whole minutes, at least 1"),
}).superRefine((val, ctx) => {
  if (!val.stationId && !val.bundleId) ctx.addIssue({ code: "custom", path: ["stationId"], message: "Choose a station" });
  if (val.paymentMethod === "upi") {
    const utr = val.utr.trim();
    if (!utr && val.walkIn) ctx.addIssue({ code: "custom", path: ["utr"], message: "Enter the UTR from the bank app: the walk-in is confirmed and started now" });
    else if (utr && !/^[A-Za-z0-9]{6,30}$/.test(utr)) ctx.addIssue({ code: "custom", path: ["utr"], message: "A UTR is 6 to 30 letters or digits" });
  }
});

/** Returns the part payment in minor units, null for the full total, or an error message. */
export function checkPaidNow(input: string, totalMinor: string): { minor: string | null; error?: string } {
  if (input.trim() === "") return { minor: null };
  // Zero is a real choice for cash: pay nothing now and settle at the end of the session (the whole total stays due).
  const minor = parseMajorToMinorAllowZero(input);
  if (!minor) return { minor: null, error: "Enter an amount, 0 or more, with at most 2 decimals" };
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

/** Option values of the station dropdown: a plain station, or an accessory entry that also fixes the accessory. */
const stationValue = (stationId: string) => `s:${stationId}`;
const accessoryValue = (accessoryId: string, stationId: string) => `a:${accessoryId}:${stationId}`;
const bundleValue = (bundleId: string) => `b:${bundleId}`;

/** Accessories one booking may carry. The venue default is 1. */
export function accessoryLimit(policyValue: unknown): number {
  return typeof policyValue === "number" && Number.isInteger(policyValue) && policyValue >= 0 ? policyValue : 1;
}

/** Adds or removes an accessory without going over the limit. */
export function toggleAccessory(current: string[], id: string, on: boolean, limit: number): string[] {
  if (!on) return current.filter((x) => x !== id);
  if (current.includes(id) || current.length >= limit) return current;
  return [...current, id];
}

/** One-tap choice buttons (radio group): replaces dropdowns for the things staff pick on every booking. */
function ChoiceGroup({ label, value, onChange, options, tile, id }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string; hint?: string }[]; tile?: boolean; id?: string }) {
  return (
    <div id={id} role="radiogroup" aria-label={label} className={cn("flex flex-wrap gap-2", tile && "grid grid-cols-2 sm:grid-cols-3")}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "rounded-lg border text-left text-body font-medium",
              tile ? "flex flex-col gap-0.5 px-3 py-2.5" : "px-3.5 py-2",
              on ? "border-primary bg-primary-subtle text-primary-text" : "bg-surface-muted/50 text-foreground hover:border-border-strong hover:bg-surface-muted",
            )}
          >
            <span>{o.label}</span>
            {o.hint ? <span className="text-caption font-normal text-foreground-muted">{o.hint}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/** `fast`: the phone console (/fast/new): no page frame, and the flow ends back in /fast instead of the admin booking page. */
export function BookingWizardScreen({ fast = false }: { fast?: boolean } = {}) {
  const { can } = useSession();
  const [run, setRun] = useState(0);
  if (fast) return can("operations.manage") ? <Wizard key={run} fast onNew={() => setRun((n) => n + 1)} /> : <ForbiddenState />;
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
          <Icon name="chevronLeft" /> Back to bookings
        </Link>
      }
    >
      <Wizard key={run} onNew={() => setRun((n) => n + 1)} />
    </ScreenFrame>
  );
}

function looksLikePhone(q: string): boolean {
  return /^[\d\s+()-]{6,}$/.test(q.trim());
}

/** Step 1: type to find a customer, pick with the mouse or the keyboard, or create one inline. */
function CustomerPicker({ onPick, error }: { onPick: (c: Customer) => void; error?: string }) {
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  // The server does the searching and returns at most 8 rows, so the list stays small however many customers exist.
  // The query waits for a pause in typing and keeps showing the previous rows meanwhile, so it neither floods the API nor flickers.
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const customers = useResourceList("customers", { q: debounced || undefined, limit: 8 }, { keepPrevious: true });
  // Suggestions show straight away; typing narrows them.
  const results = (customers.data?.items ?? []).filter((c) => c.status === "active");
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // What was typed becomes the start of the new customer: digits are a phone number, anything else a name.
  const prefill = q.trim() ? (looksLikePhone(q) ? { phone: q.replace(/[^\d+]/g, "") } : { name: q.trim() }) : undefined;

  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      optionRefs.current[0]?.focus();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (results[0]) onPick(results[0]);
      else if (q.trim() && q.trim() === debounced && customers.data) setCreating(true);
    }
  };
  const onOptionKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      optionRefs.current[Math.min(i + 1, results.length - 1)]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (i === 0) document.getElementById("f-customer-search")?.focus();
      else optionRefs.current[i - 1]?.focus();
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <FormField label="Find customer" help="Search by name, phone or UID, then press Enter or tap a customer to start." error={error} required>
            <Input id="f-customer-search" autoFocus autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onInputKey} />
          </FormField>
        </div>
        <Button icon="add" variant="secondary" className="mb-[1.625rem]" onClick={() => setCreating(true)}>
          New customer
        </Button>
      </div>
      {customers.error ? <ErrorState error={customers.error} onRetry={() => void customers.refetch()} /> : null}
      <ul aria-label="Customers" className="flex flex-col gap-1">
        {results.map((c, i) => (
          <li key={c.id}>
            <button
              ref={(el) => {
                optionRefs.current[i] = el;
              }}
              type="button"
              onClick={() => onPick(c)}
              onKeyDown={(e) => onOptionKey(e, i)}
              className="flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-surface-muted focus-visible:outline focus-visible:outline-2"
            >
              <span className="font-medium">{c.name}</span>
              <span className="text-foreground-muted">{c.phone}</span>
            </button>
          </li>
        ))}
      </ul>
      {!q.trim() && customers.data?.nextCursor ? <p className="text-caption text-foreground-muted">Showing a few customers. Type a name or phone number to find anyone else.</p> : null}
      {q.trim() && q.trim() === debounced && customers.data && results.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-3">
          <p className="text-body text-foreground-muted">No customer matches “{q.trim()}”.</p>
          <Button icon="add" onClick={() => setCreating(true)}>
            Add {looksLikePhone(q) ? "this number" : "this name"} as a new customer
          </Button>
        </div>
      ) : null}
      {creating ? (
        <CustomerFormDialog
          open
          initial={prefill}
          onOpenChange={(o) => !o && setCreating(false)}
          onSaved={(c) => {
            setCreating(false);
            onPick(c);
          }}
        />
      ) : null}
    </>
  );
}

function Wizard({ onNew, fast = false }: { onNew: () => void; fast?: boolean }) {
  const api = useApi();
  const venueId = useVenueId();
  const venue = useVenue();
  const methods = usePaymentMethods();
  const [step, setStep] = useState(0);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [quoteState, setQuoteState] = useState<{ key: string; quote: Quote } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [bookedWith, setBookedWith] = useState<PaymentMethod | null>(null);
  const [customStart, setCustomStart] = useState(false);

  const games = useResourceList("games", { limit: 100 });
  const accessories = useResourceList("accessories", { limit: 100 });
  const stations = useResourceList("stations", { limit: 100 });
  const bundleDefs = useResourceList("bundles", { limit: 100 });

  const form = useForm<Values, unknown, Out>({
    resolver: zodResolver(schema),
    defaultValues: { customerId: "", stationId: "", bundleId: "", players: 1, gameId: "", accessoryIds: [], start: isoToZonedLocal(new Date().toISOString(), venue.timezone), walkIn: true, duration: 60, paymentMethod: "cash", paidNow: "", utr: "", rewardMinutes: "" },
  });
  const v = useWatch({ control: form.control }) as Values;
  const { errors } = form.formState;
  const router = useRouter();
  // Opened from a live-floor card: ?station=<id> preselects the station.
  useEffect(() => {
    const st = new URLSearchParams(window.location.search).get("station");
    if (st) form.setValue("stationId", st);
  }, [form]);
  // A booking that starts now (or within a quarter of an hour) is a desk booking; there is no separate switch for it.
  useEffect(() => {
    const ms = v.start ? new Date(zonedLocalToIso(v.start, venue.timezone) ?? "").getTime() : NaN;
    form.setValue("walkIn", Number.isFinite(ms) && ms <= Date.now() + 15 * 60_000);
  }, [v.start, venue.timezone, form]);

  const rewards = useCustomerRewards(v.customerId || undefined);
  const startIso = zonedLocalToIso(v.start, venue.timezone);
  const durationOk = Number.isInteger(Number(v.duration)) && Number(v.duration) >= 15 && Number(v.duration) <= 720;

  // ---- stations that are free for the whole window (booked ones never appear) ----
  const slot = startIso && durationOk ? { startAt: startIso, durationMinutes: Number(v.duration) } : null;
  const free = useFreeStations(slot);
  const accessoryEntries = useMemo(
    () => (accessories.data?.items ?? []).filter((a) => a.status === "active" && a.stockTotal > 0 && a.pricingMode === "own" && ((a.compatibleStationTypeIds?.length ?? 0) > 0 || (a.compatibleStationIds?.length ?? 0) > 0)),
    [accessories.data],
  );
  const accessoryFree = useFreeStationsForAccessories(slot, accessoryEntries.map((a) => a.id));

  const policies = useConfig("policies");
  const maxAccessories = accessoryLimit((policies.data?.values as { maxAccessoriesPerBooking?: unknown } | undefined)?.maxAccessoriesPerBooking);

  const stationOptions = useMemo(() => {
    const bundleOptions = (free.data?.bundles ?? []).map((b) => ({ value: bundleValue(b.id), label: `${b.name} (bundle, ${b.playerCount} players)` }));
    const plain = (free.data?.stations ?? []).map((s) => ({ value: stationValue(s.id), label: `${s.name} (up to ${s.capacity} players)` }));
    const linked = accessoryEntries.flatMap((a, i) =>
      (accessoryFree[i]?.data?.stations ?? []).map((s) => ({ value: accessoryValue(a.id, s.id), label: `${a.name} on ${s.name}` })),
    );
    return [...plain, ...bundleOptions, ...linked];
  }, [free.data, accessoryEntries, accessoryFree]);
  const freeStations = free.data?.stations ?? [];
  const bundle = v.bundleId ? (free.data?.bundles ?? []).find((b) => b.id === v.bundleId) : undefined;
  const station = freeStations.find((s) => s.id === v.stationId) ?? stations.data?.items.find((s) => s.id === v.stationId);
  const memberStations = bundle ? bundle.stationIds.map((id) => stations.data?.items.find((s) => s.id === id)) : [];
  const stationCapacity = bundle ? bundle.playerCount : station?.capacity;
  const chosenName = bundle?.name ?? station?.name;

  const linkedAccessory = (v.accessoryIds ?? []).find((id) => stationOptions.some((o) => o.value === accessoryValue(id, v.stationId)));
  const selectedValue = v.bundleId ? bundleValue(v.bundleId) : v.stationId ? (linkedAccessory ? accessoryValue(linkedAccessory, v.stationId) : stationValue(v.stationId)) : "";
  const stationStillFree = v.bundleId ? stationOptions.some((o) => o.value === bundleValue(v.bundleId)) : !v.stationId || stationOptions.some((o) => o.value === stationValue(v.stationId) || o.value.endsWith(`:${v.stationId}`));
  // A station that stops being free (time or duration changed, or someone booked it) leaves the selection.
  useEffect(() => {
    if (step === 1 && free.data && (v.stationId || v.bundleId) && !stationStillFree) {
      form.setValue("stationId", "");
      form.setValue("bundleId", "");
      form.setValue("gameId", "");
      form.setValue("accessoryIds", []);
    }
  }, [step, free.data, v.stationId, v.bundleId, stationStillFree, form]);

  // A bundle is compatible with a game or accessory only when every station of it is.
  const usedStations = (bundle ? memberStations : [station]).filter((x): x is NonNullable<typeof x> => Boolean(x));
  const compatibleGames = (games.data?.items ?? []).filter((g) => g.status === "active" && usedStations.every((st) => fitsStation(g, st)));
  const bundleAllowsAccessory = bundle ? (bundleDefs.data?.items.find((b) => b.id === bundle.id)?.allowAccessory ?? bundle.allowAccessory !== false) : true;
  const accessoriesAllowed = maxAccessories > 0 && bundleAllowsAccessory;
  const chosenGame = compatibleGames.find((g) => g.id === v.gameId);
  const compatibleAccessories = accessoriesAllowed
    ? (accessories.data?.items ?? []).filter((a) => a.status === "active" && a.stockTotal > 0 && usedStations.every((st) => fitsStation(a, st)) && gameAcceptsAccessory(chosenGame, a.id))
    : [];
  // Changing the game drops any chosen accessory it does not work with.
  useEffect(() => {
    const chosen = v.accessoryIds ?? [];
    const keep = chosen.filter((id) => gameAcceptsAccessory(chosenGame, id));
    if (keep.length !== chosen.length) form.setValue("accessoryIds", keep);
  }, [chosenGame, v.accessoryIds, form]);
  // A VR or wheel title needs its headset or wheel: add it for the operator (the server refuses the booking without it).
  useEffect(() => {
    const need = chosenGame?.compatibleAccessoryIds ?? [];
    if (!need.length || (v.accessoryIds ?? []).some((id) => need.includes(id))) return;
    const pick = compatibleAccessories.find((a) => need.includes(a.id));
    if (pick) form.setValue("accessoryIds", [pick.id]);
  }, [chosenGame, v.accessoryIds, compatibleAccessories, form]);
  // Fewest clicks: a single compatible game is chosen for the operator.
  useEffect(() => {
    if (step === 1 && (v.stationId || v.bundleId) && !v.gameId && compatibleGames.length === 1) form.setValue("gameId", compatibleGames[0].id);
  }, [step, v.stationId, v.bundleId, v.gameId, compatibleGames, form]);

  const players = Number(v.players);
  const playersOk = Number.isInteger(players) && players >= 1 && (stationCapacity === undefined || players <= stationCapacity);

  // ---- live quote: asked whenever the inputs are complete ----
  const quoteMutation = useMutation({
    // The variable only tags the answer with the inputs it was asked for.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    mutationFn: (_key: string) =>
      api.quotes.create(venueId, {
        customerId: v.customerId,
        ...(v.bundleId ? { bundleId: v.bundleId } : { stationId: v.stationId }),
        players,
        ...(v.gameId === OTHER_GAME ? { gameChoice: OTHER_GAME } : { gameId: v.gameId }),
        ...((v.accessoryIds ?? []).length ? { accessoryIds: v.accessoryIds } : {}),
        startAt: startIso!,
        durationMinutes: Number(v.duration),
        ...(parseRewardMinutes(v.rewardMinutes ?? "").minutes ? { rewardSelection: String(parseRewardMinutes(v.rewardMinutes ?? "").minutes) } : {}),
        ...(v.walkIn ? { walkIn: true } : {}),
      }),
    onSuccess: (q, k) => setQuoteState({ key: k, quote: q }),
  });
  const quoteReady = step === 1 && Boolean(v.customerId && (v.stationId || v.bundleId) && v.gameId && startIso && durationOk && playersOk && stationStillFree);
  const key = JSON.stringify([quoteReady, v.customerId, v.stationId, v.bundleId, v.gameId, v.accessoryIds, players, startIso, v.duration, v.rewardMinutes, v.walkIn]);
  const { mutate: askQuote } = quoteMutation;
  // Only a quote asked for the current inputs counts; an older answer is ignored.
  const quote = quoteState && quoteState.key === key ? quoteState.quote : null;
  useEffect(() => {
    if (!quoteReady) return;
    const t = setTimeout(() => askQuote(key), 300);
    return () => clearTimeout(t);
  }, [key, quoteReady, askQuote]);

  const create = useVenueMutation({
    intent: "booking.create",
    mutationFn: (c, vars: { quote: Quote; paymentMethod: PaymentMethod; walkIn: boolean; paidNowMinor: string | null; utr: string | null }) =>
      c.api.bookings.create(c.venueId, { quoteId: vars.quote.quoteId, paymentMethod: vars.paymentMethod, expectedQuoteTotal: vars.quote.total, ...(vars.paidNowMinor ? { amountPaidMinor: vars.paidNowMinor } : {}), ...(vars.utr ? { utr: vars.utr } : {}), ...(vars.walkIn ? { walkIn: true } : {}) }, { idempotencyKey: c.idempotencyKey }),
  });
  const { checkIn } = useBookingMutations();
  const { toast } = useToast();

  const pickCustomer = (c: Customer) => {
    setCustomer(c);
    form.setValue("customerId", c.id, { shouldValidate: true });
    goTo(1);
  };
  const goTo = (n: number) => {
    setStepError(null);
    if (n === 1 && form.getValues("walkIn")) form.setValue("start", isoToZonedLocal(new Date().toISOString(), venue.timezone));
    setStep(n);
  };
  useEffect(() => {
    if (step === 1) document.getElementById("f-station")?.focus();
  }, [step]);

  const chooseStation = (val: string) => {
    const [kind, a, b] = val.split(":");
    if (kind === "b") {
      const picked = (free.data?.bundles ?? []).find((x) => x.id === a);
      form.setValue("bundleId", a, { shouldValidate: true });
      form.setValue("stationId", "");
      form.setValue("gameId", "");
      form.setValue("accessoryIds", []);
      if (picked) form.setValue("players", picked.playerCount, { shouldValidate: true });
      return;
    }
    const nextStation = kind === "a" ? b : a;
    const changed = nextStation !== form.getValues("stationId") || form.getValues("bundleId") !== "";
    form.setValue("bundleId", "");
    form.setValue("stationId", nextStation, { shouldValidate: true });
    form.setValue("accessoryIds", kind === "a" ? [a] : changed ? [] : form.getValues("accessoryIds"));
    if (changed) form.setValue("gameId", "");
  };

  const quoteExpired = useExpired(quote?.expiresAt);
  const result = create.data;
  const created = useBooking(result?.booking.id);
  const liveState = created.data?.booking.state ?? result?.booking.state;

  const book = form.handleSubmit((values) => {
    if (!quote) return;
    if (!stationStillFree) {
      setStepError("That station or bundle is no longer free. Choose another one or another time.");
      return;
    }
    if (stationCapacity !== undefined && values.players > stationCapacity) {
      form.setError("players", { message: `${chosenName ?? "The station"} fits at most ${stationCapacity} players` });
      return;
    }
    const paid = values.paymentMethod === "cash" ? checkPaidNow(values.paidNow, quote.total.amountMinor) : values.paidNow.trim() === "" ? { minor: null } : { minor: null, error: "A part payment is for cash only. Choose Cash or leave this empty" };
    if (paid.error) {
      form.setError("paidNow", { message: paid.error });
      return;
    }
    setBookedWith(values.paymentMethod);
    const utr = values.paymentMethod === "upi" && values.utr.trim() ? values.utr.trim() : null;
    create.mutate(
      { quote, paymentMethod: values.paymentMethod, walkIn: values.walkIn, paidNowMinor: paid.minor, utr },
      {
        onSuccess: async (r) => {
          // A walk-in is at the desk: create AND start in one flow, so it never waits as "confirmed" for a Start press. No customer code is needed (walk-ins have none).
          if (values.walkIn && r.booking.state === "confirmed" && r.booking.permittedActions.includes("check_in")) {
            try {
              await checkIn.mutateAsync({ booking: r.booking, actualArrivalAt: new Date().toISOString() });
              toast({ title: "Session started", description: `${r.booking.customerName} is on ${r.booking.stationName}`, tone: "success" });
            } catch {
              toast({ title: "Booked, but the session did not start", description: "Open the booking and press Check in once the station is free.", tone: "warning" });
            }
          }
          router.push(fast ? (values.walkIn ? "/fast" : "/fast/bookings") : `/bookings/${r.booking.id}`);
        },
      },
    );
  });

  if (result) {
    const awaitingUpi = liveState === "pending_payment" && bookedWith === "upi";
    return (
      <Card>
        <CardContent className="flex flex-col gap-4 p-6">
          <h2 className="text-lg font-medium">Booking created</h2>
          <div className="flex items-center gap-2 text-sm">
            Status: {liveState ? <StatusBadge kind="booking" value={liveState} /> : null}
          </div>
          {awaitingUpi ? (
            <>
              <p role="status" className="text-sm font-medium">Awaiting payment confirmation</p>
              <p className="text-sm text-foreground-muted">
                The UPI payment is not confirmed yet. Confirm it with the UTR from the bank app, here or later from the booking page.
                {result.hold ? ` The station is held until ${formatInstant(result.hold.expiresAt, venue.timezone)}.` : ""}
              </p>
              <Button icon="confirm" className="self-start" onClick={() => setConfirming(true)}>
                Confirm payment
              </Button>
              {confirming ? <ConfirmPaymentDialog bookingId={result.booking.id} open onOpenChange={setConfirming} onDone={() => void created.refetch()} /> : null}
            </>
          ) : null}
          {liveState === "pending_payment" && result.hold && !awaitingUpi ? (
            <>
              <HoldCountdown expiresAt={result.hold.expiresAt} onExpired={() => void created.refetch()} />
              <p className="text-sm text-foreground-muted">Waiting for the payment provider. This page does not confirm the booking; the status above comes from the server.</p>
              <Button icon="refresh" variant="secondary" className="self-start" onClick={() => void created.refetch()} loading={created.isFetching}>
                Refresh status
              </Button>
            </>
          ) : null}
          {liveState === "expired" ? <p role="alert" className="text-sm text-tone-danger-fg">The hold expired and the booking was not confirmed.</p> : null}
          <div className="flex flex-wrap gap-2">
            <Link className={buttonVariants({ variant: "secondary" })} href={fast ? "/fast/bookings" : `/bookings/${result.booking.id}`}>
              <Icon name="bookings" /> {fast ? "Back to bookings" : "Open booking"}
            </Link>
            <Button icon="calendarAdd" variant="secondary" onClick={onNew}>
              New booking
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const bookingConflict = create.error instanceof ApiError && ["STATION_CONFLICT", "REWARD_BALANCE_CONFLICT", "HOLD_EXPIRED"].includes(create.error.code);
  const paymentOptions = methods.map((m) => ({ value: m, label: METHOD_LABEL[m] }));

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className={cn("flex max-w-3xl flex-col gap-5 p-6", fast && "p-4")}>
          {step === 0 ? (
            <>
              <CustomerPicker onPick={pickCustomer} error={errors.customerId?.message} />
            </>
          ) : null}

          {step === 1 ? (
            <form onSubmit={book} noValidate className="flex flex-col gap-4">
              <p className="text-sm">
                Customer: <strong>{customer?.name ?? "Selected customer"}</strong>{" "}
                <button type="button" className="text-primary-text underline-offset-2 hover:underline" onClick={() => goTo(0)}>
                  Change
                </button>
              </p>

              <FormField label="Duration" error={errors.duration?.message} required>
                <div className="flex flex-wrap items-center gap-2">
                  <ChoiceGroup
                    label="Duration"
                    value={String(v.duration)}
                    onChange={(x) => form.setValue("duration", Number(x), { shouldValidate: true })}
                    options={[30, 60, 90, 120].map((m) => ({ value: String(m), label: m === 60 ? "1 hr" : m === 120 ? "2 hrs" : `${m} min` }))}
                  />
                  <Input aria-label="Custom duration in minutes" className="w-24" type="number" inputMode="numeric" min={15} step={15} placeholder="Other" {...form.register("duration", { onChange: () => void form.trigger("duration") })} />
                </div>
              </FormField>
              {v.walkIn && !customStart ? (
                <p className="text-body text-foreground-muted">
                  Starts now.{" "}
                  <button type="button" className="text-primary-text underline-offset-2 hover:underline" onClick={() => setCustomStart(true)}>
                    Change start time
                  </button>
                </p>
              ) : (
                <FormField label="Start" error={errors.start?.message} help={`Venue time (${venue.timezone}). A start within 15 minutes is a walk-in.`} required>
                  <Input type="datetime-local" {...form.register("start")} />
                </FormField>
              )}

              <Controller
                control={form.control}
                name="stationId"
                render={() => (
                  <FormField
                    label="Station"
                    error={errors.stationId?.message}
                    help={free.data && stationOptions.length === 0 ? (free.data.reason === "outside_hours" ? "The venue is closed at that time." : "No station is free for that time and duration.") : "Only stations that are free for the whole time are listed."}
                    required
                  >
                    <ChoiceGroup
                      id="f-station"
                      label="Station"
                      tile
                      value={selectedValue}
                      onChange={chooseStation}
                      options={stationOptions}
                    />
                  </FormField>
                )}
              />
              {free.error ? <ActionError error={free.error} /> : null}

              {v.stationId || v.bundleId ? (
                <Controller
                  control={form.control}
                  name="gameId"
                  render={({ field }) => (
                    <FormField label="Game" error={errors.gameId?.message} help={v.stationId || v.bundleId ? "Pick Other if the game will change during the session (plain station rate)." : "Choose a station first."} required>
                      <ChoiceGroup label="Game" tile value={field.value} onChange={field.onChange} options={[...compatibleGames.map((g) => ({ value: g.id, label: g.name })), { value: OTHER_GAME, label: OTHER_GAME_LABEL, hint: "Priced at the plain station rate" }]} />
                    </FormField>
                  )}
                />
              ) : null}
              <div className="max-w-xs">
              <FormField label="Number of players" error={errors.players?.message} help={bundle ? `${bundle.name} is priced for ${bundle.playerCount} players.` : station && stationCapacity ? `${station.name} fits up to ${stationCapacity} players.` : undefined} required>
                <Input type="number" inputMode="numeric" min={1} max={stationCapacity} readOnly={Boolean(bundle)} {...form.register("players", { onChange: () => void form.trigger("players") })} />
              </FormField>
              </div>
              {stationCapacity !== undefined && players > stationCapacity ? <p role="alert" className="text-xs text-tone-danger-fg">{chosenName} fits at most {stationCapacity} players</p> : null}

              {maxAccessories === 0 ? null : maxAccessories <= 1 ? (
                <Controller
                  control={form.control}
                  name="accessoryIds"
                  render={({ field }) => (
                    <FormField label="Accessory (at most one unit)" error={errors.accessoryIds?.message} help={!bundleAllowsAccessory ? "This bundle does not allow accessories." : "Accessories that fit the chosen station and are in stock."}>
                      <Select value={(field.value ?? [])[0] ?? NONE} onValueChange={(val) => field.onChange(val === NONE ? [] : [val])} options={[{ value: NONE, label: "No accessory" }, ...compatibleAccessories.map((a) => ({ value: a.id, label: a.name }))]} />
                    </FormField>
                  )}
                />
              ) : (
                <fieldset className="flex flex-col gap-2">
                  <legend className="text-sm font-medium">Accessories (up to {maxAccessories})</legend>
                  {compatibleAccessories.length === 0 ? <p className="text-sm text-foreground-muted">{!bundleAllowsAccessory ? "This bundle does not allow accessories." : "No accessories fit the chosen station."}</p> : null}
                  {compatibleAccessories.map((a) => {
                    const on = (v.accessoryIds ?? []).includes(a.id);
                    const full = !on && (v.accessoryIds ?? []).length >= maxAccessories;
                    return (
                      <div key={a.id} className="flex items-center gap-2">
                        <Checkbox id={`f-acc-${a.id}`} checked={on} disabled={full} onCheckedChange={(c) => form.setValue("accessoryIds", toggleAccessory(form.getValues("accessoryIds") ?? [], a.id, c === true, maxAccessories))} />
                        <Label htmlFor={`f-acc-${a.id}`}>{a.name}</Label>
                      </div>
                    );
                  })}
                  {(v.accessoryIds ?? []).length >= maxAccessories ? <p className="text-xs text-foreground-muted">The limit of {maxAccessories} accessories is reached.</p> : null}
                </fieldset>
              )}

              <div className="flex flex-col gap-2" aria-live="polite">
                {quoteMutation.isPending ? <p role="status" className="text-sm">Getting the price from the server</p> : null}
                <ActionError error={quoteMutation.error} />
                {quote ? (
                  <div className="flex flex-col gap-2 rounded-md border p-3" aria-label="Itemized quote" role="group">
                    <ul className="flex flex-col gap-1 text-sm">
                      {quote.lines.map((l) => (
                        <li key={l.label} className="flex justify-between gap-4">
                          <span>{l.label}</span>
                          <span>{formatMoney(l.amount)}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="flex justify-between border-t pt-2 font-medium">
                      <span>Total</span>
                      <span>{formatMoney(quote.total)}</span>
                    </p>
                    {quote.eligibleBenefits.length ? <p className="text-sm">Benefits applied: {quote.eligibleBenefits.join(", ")}</p> : null}
                    <QuoteBenefits quote={quote} rewardRequested={Boolean(parseRewardMinutes(v.rewardMinutes ?? "").minutes)} />
                    <p className="text-xs text-foreground-muted">
                      {chosenName}, {formatInstant(startIso ?? "", venue.timezone)}, {String(v.duration)} min. Quote valid until {formatInstant(quote.expiresAt, venue.timezone, { timeStyle: "short" })}.
                    </p>
                    {quoteExpired ? <p role="alert" className="text-sm text-tone-danger-fg">This quote expired. Request a new one.</p> : null}
                  </div>
                ) : !quoteMutation.isPending ? (
                  <p className="text-sm text-foreground-muted">The price appears once the station, game and time are chosen.</p>
                ) : null}
                {quoteExpired ? (
                  <Button icon="refresh" variant="secondary" className="self-start" loading={quoteMutation.isPending} onClick={() => askQuote(key)}>
                    Refresh quote
                  </Button>
                ) : null}
              </div>

              <Controller
                control={form.control}
                name="paymentMethod"
                render={({ field }) => (
                  <FormField label="Payment method" error={errors.paymentMethod?.message} help={field.value === "upi" ? (v.walkIn ? "Enter the UTR below: the payment is confirmed and the session starts now." : "Enter the UTR to confirm now, or leave it empty and confirm later.") : undefined} required>
                    <ChoiceGroup label="Payment method" value={field.value} onChange={field.onChange} options={paymentOptions} />
                  </FormField>
                )}
              />
              {v.paymentMethod === "upi" ? (
                <FormField label="UTR" error={errors.utr?.message} help="The bank reference of the UPI transfer, 6 to 30 letters or digits." required={v.walkIn}>
                  <Input autoComplete="off" {...form.register("utr")} />
                </FormField>
              ) : null}
              <details className="rounded-md border p-3">
                <summary className="cursor-pointer text-sm font-medium">Rewards and part payment</summary>
                <div className="mt-3 flex flex-col gap-4">
                  <FormField
                    label="Reward minutes to use"
                    error={errors.rewardMinutes?.message}
                    help={rewards.data ? `Available: ${rewards.data.availableMinutes} min. Leave blank to use none. The server applies them earliest-expiring first and shows the result in the quote.` : "Leave blank to use none. The server shows the result in the quote."}
                  >
                    <Input type="number" inputMode="numeric" min={1} step={1} {...form.register("rewardMinutes")} />
                  </FormField>
                  {quote ? <p className="text-sm">Total to pay: <strong>{formatMoney(quote.total)}</strong></p> : null}
                  <FormField label="Amount to pay now" error={errors.paidNow?.message} help="Leave empty to pay the full total. A smaller amount is a part payment, and the rest is tracked as a due for this customer.">
                    <Input inputMode="decimal" autoComplete="off" {...form.register("paidNow")} />
                  </FormField>
                  {quote && paidPreview(v.paidNow, quote) ? <p className="text-sm" data-testid="remaining-due">Remaining due after this payment: <strong>{paidPreview(v.paidNow, quote)}</strong></p> : null}
                </div>
              </details>
              {v.customerId ? <WizardDues customerId={v.customerId} /> : null}
              <ActionError error={create.error} />
              {bookingConflict ? <p className="text-sm text-foreground-muted">Change the time or the station above, then book again.</p> : null}
              {stepError ? (
                <p role="alert" className="rounded-md border border-tone-danger-border bg-tone-danger-bg p-3 text-sm text-tone-danger-fg">
                  {stepError}
                </p>
              ) : null}
              <div className={cn("sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t bg-surface py-4", fast ? "-mx-4 -mb-4 px-4" : "-mx-6 -mb-6 px-6")}>
                <div className="flex flex-col">
                  <span className="text-caption text-foreground-muted">Total</span>
                  <span className="text-stat" data-numeric>{quote ? formatMoney(quote.total) : "—"}</span>
                </div>
                <Button size="lg" icon={v.walkIn ? "play" : "calendarAdd"} type="submit" loading={create.isPending} disabled={!quote || quoteExpired}>
                  {v.walkIn ? "Start session" : "Book"}
                </Button>
              </div>
            </form>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

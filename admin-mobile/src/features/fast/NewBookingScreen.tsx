import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import {
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { z } from "zod";
import { ActionError } from "@/components/ui/ActionError";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { FormField, Input } from "@/components/ui/Input";
import { SelectModal } from "@/components/ui/SelectModal";
import { ErrorState } from "@/components/ui/States";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useToast } from "@/components/ui/Toast";
import { VenueDateTimePicker } from "@/components/ui/VenueDateTimePicker";
import { Icon } from "@/design-system/icons";
import { radius, spacing, useTheme } from "@/design-system/theme";
import { ConfirmPaymentModal } from "@/features/bookings/ConfirmPaymentModal";
import { HoldCountdown } from "@/features/bookings/HoldCountdown";
import { QuoteBenefits } from "@/features/bookings/QuoteBenefits";
import {
  useBookingMutations,
  useFreeStations,
  useFreeStationsForAccessories,
  usePaymentMethods,
} from "@/features/bookings/hooks";
import { isoToZonedLocal, zonedLocalToIso } from "@/features/bookings/time";
import { useExpired } from "@/features/bookings/use-expired";
import { CustomerFormModal } from "@/features/customers/CustomerFormModal";
import { useCustomerRewards } from "@/features/customers/hooks";
import { CustomerDuesPanel } from "@/features/documents/DuesPanel";
import { useCustomerDues } from "@/features/documents/hooks";
import { parseRewardMinutes } from "@/features/loyalty/reward-rules";
import { parseMajorToMinorAllowZero } from "@/features/payments/lib";
import { OTHER_GAME, OTHER_GAME_LABEL } from "@/features/sessions/ChangeGameModal";
import { ApiError } from "@/lib/api";
import type { Customer, PaymentMethod, Quote } from "@/lib/api/schemas";
import { useVenue, useVenueId } from "@/lib/auth/session";
import { fitsStation, gameAcceptsAccessory } from "@/lib/compat";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { useApi, useBooking, useConfig, useResourceList, useVenueMutation } from "@/lib/query/hooks";

const NONE = "none";
const METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: "Cash",
  upi: "UPI",
  razorpay: "Razorpay link",
};

const schema = z
  .object({
    customerId: z.string().min(1, "Choose a customer"),
    stationId: z.string(),
    bundleId: z.string(),
    players: z.coerce
      .number({ message: "Enter the number of players" })
      .int("Use a whole number")
      .min(1, "At least 1 player"),
    gameId: z.string().min(1, "Choose a game"),
    accessoryIds: z.array(z.string()),
    start: z.string().min(1, "Choose a start date and time"),
    walkIn: z.boolean(),
    duration: z.coerce
      .number({ message: "Enter the duration in minutes" })
      .int("Use whole minutes")
      .min(15, "At least 15 minutes")
      .max(720, "At most 12 hours"),
    paymentMethod: z.enum(["cash", "upi", "razorpay"], { message: "Choose a payment method" }),
    paidNow: z.string(),
    utr: z.string(),
    rewardMinutes: z
      .string()
      .refine((x) => parseRewardMinutes(x).error === undefined, "Use whole minutes, at least 1"),
  })
  .superRefine((val, ctx) => {
    if (!val.stationId && !val.bundleId) {
      ctx.addIssue({ code: "custom", path: ["stationId"], message: "Choose a station" });
    }
    if (val.paymentMethod === "upi") {
      const utr = val.utr.trim();
      if (!utr && val.walkIn) {
        ctx.addIssue({
          code: "custom",
          path: ["utr"],
          message: "Enter the UTR from the bank app: the walk-in is confirmed and started now",
        });
      } else if (utr && !/^[A-Za-z0-9]{6,30}$/.test(utr)) {
        ctx.addIssue({
          code: "custom",
          path: ["utr"],
          message: "A UTR is 6 to 30 letters or digits",
        });
      }
    }
  });

type Values = z.input<typeof schema>;
type Out = z.output<typeof schema>;

function checkPaidNow(input: string, totalMinor: string): { minor: string | null; error?: string } {
  if (input.trim() === "") return { minor: null };
  const minor = parseMajorToMinorAllowZero(input);
  if (!minor) return { minor: null, error: "Enter an amount, 0 or more, with at most 2 decimals" };
  if (BigInt(minor) > BigInt(totalMinor)) return { minor: null, error: "Cannot exceed the total to pay" };
  return { minor: BigInt(minor) === BigInt(totalMinor) ? null : minor };
}

function paidPreview(input: string, quote: Quote): string | null {
  const r = checkPaidNow(input, quote.total.amountMinor);
  if (r.error || !r.minor) return null;
  return formatMoney({
    amountMinor: String(BigInt(quote.total.amountMinor) - BigInt(r.minor)),
    currency: quote.total.currency,
  });
}

const stationValue = (stationId: string) => `s:${stationId}`;
const accessoryValue = (accessoryId: string, stationId: string) => `a:${accessoryId}:${stationId}`;
const bundleValue = (bundleId: string) => `b:${bundleId}`;

function accessoryLimit(policyValue: unknown): number {
  return typeof policyValue === "number" && Number.isInteger(policyValue) && policyValue >= 0
    ? policyValue
    : 1;
}

function toggleAccessory(current: string[], id: string, on: boolean, limit: number): string[] {
  if (!on) return current.filter((x) => x !== id);
  if (current.includes(id) || current.length >= limit) return current;
  return [...current, id];
}

function looksLikePhone(q: string): boolean {
  return /^[\d\s+()-]{6,}$/.test(q.trim());
}

function WizardDues({ customerId }: { customerId: string }) {
  const dues = useCustomerDues(customerId, { limit: 20 });
  return <CustomerDuesPanel query={dues} />;
}

function CustomerPicker({ onPick, error }: { onPick: (c: Customer) => void; error?: string }) {
  const theme = useTheme();
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const customers = useResourceList("customers", { q: debounced || undefined, limit: 8 }, { keepPrevious: true });
  const results = (customers.data?.items ?? []).filter((c) => c.status === "active");
  const prefill = q.trim()
    ? looksLikePhone(q)
      ? { phone: q.replace(/[^\d+]/g, "") }
      : { name: q.trim() }
    : undefined;

  return (
    <View style={styles.section}>
      <FormField
        label="Find customer"
        help="Search by name, phone or UID, then tap a customer to continue."
        error={error}
        required
      >
        <Input
          value={q}
          onChangeText={setQ}
          placeholder="Search name or phone..."
          autoFocus
          autoCorrect={false}
        />
      </FormField>

      <Button icon="add" variant="secondary" label="New customer" onPress={() => setCreating(true)} />

      {customers.error ? (
        <ErrorState error={customers.error} onRetry={() => void customers.refetch()} />
      ) : null}

      <View style={styles.custList}>
        {results.map((c) => (
          <Pressable
            key={c.id}
            accessibilityRole="button"
            onPress={() => onPick(c)}
            style={({ pressed }) => [
              styles.custRow,
              {
                borderColor: theme.border,
                backgroundColor: pressed ? theme.surfaceMuted : theme.surface,
              },
            ]}
          >
            <Text style={[styles.custName, { color: theme.foreground }]}>{c.name}</Text>
            <Text style={[styles.custPhone, { color: theme.foregroundSubtle }]}>{c.phone}</Text>
          </Pressable>
        ))}
      </View>

      {!q.trim() && customers.data?.nextCursor ? (
        <Text style={[styles.hint, { color: theme.foregroundSubtle }]}>
          Showing a few customers. Type a name or phone number to find anyone else.
        </Text>
      ) : null}

      {q.trim() && q.trim() === debounced && customers.data && results.length === 0 ? (
        <View style={[styles.emptyMatch, { borderColor: theme.borderStrong }]}>
          <Text style={[styles.hint, { color: theme.foregroundMuted }]}>
            No customer matches “{q.trim()}”.
          </Text>
          <Button
            icon="add"
            label={`Add ${looksLikePhone(q) ? "this number" : "this name"} as a new customer`}
            onPress={() => setCreating(true)}
          />
        </View>
      ) : null}

      {creating ? (
        <CustomerFormModal
          visible
          initial={prefill}
          onClose={() => setCreating(false)}
          onSaved={(c) => {
            setCreating(false);
            onPick(c);
          }}
        />
      ) : null}
    </View>
  );
}

function WizardInner({
  initialStationId,
  step,
  setStep,
  onNew,
  onResultChange,
}: {
  initialStationId?: string;
  step: number;
  setStep: (n: number) => void;
  onNew: () => void;
  onResultChange: (hasResult: boolean) => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const api = useApi();
  const venueId = useVenueId();
  const venue = useVenue();
  const methods = usePaymentMethods();
  const { toast } = useToast();

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [quoteState, setQuoteState] = useState<{ key: string; quote: Quote } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [bookedWith, setBookedWith] = useState<PaymentMethod | null>(null);
  const [customStart, setCustomStart] = useState(false);
  const [extrasOpen, setExtrasOpen] = useState(false);

  const games = useResourceList("games", { limit: 100 });
  const accessories = useResourceList("accessories", { limit: 100 });
  const stations = useResourceList("stations", { limit: 100 });
  const bundleDefs = useResourceList("bundles", { limit: 100 });

  const form = useForm<Values, unknown, Out>({
    resolver: zodResolver(schema),
    defaultValues: {
      customerId: "",
      stationId: initialStationId ?? "",
      bundleId: "",
      players: 1,
      gameId: "",
      accessoryIds: [],
      start: isoToZonedLocal(new Date().toISOString(), venue.timezone),
      walkIn: true,
      duration: 60,
      paymentMethod: "cash",
      paidNow: "",
      utr: "",
      rewardMinutes: "",
    },
  });

  const v = useWatch({ control: form.control }) as Values;
  const { errors } = form.formState;

  useEffect(() => {
    const ms = v.start ? new Date(zonedLocalToIso(v.start, venue.timezone) ?? "").getTime() : NaN;
    form.setValue("walkIn", Number.isFinite(ms) && ms <= Date.now() + 15 * 60_000);
  }, [v.start, venue.timezone, form]);

  const rewards = useCustomerRewards(v.customerId || undefined);
  const startIso = zonedLocalToIso(v.start, venue.timezone);
  const durationNum = Number(v.duration);
  const durationOk = Number.isInteger(durationNum) && durationNum >= 15 && durationNum <= 720;

  const slot = startIso && durationOk ? { startAt: startIso, durationMinutes: durationNum } : null;
  const free = useFreeStations(slot);
  const accessoryEntries = useMemo(
    () =>
      (accessories.data?.items ?? []).filter(
        (a) =>
          a.status === "active" &&
          a.stockTotal > 0 &&
          a.pricingMode === "own" &&
          ((a.compatibleStationTypeIds?.length ?? 0) > 0 || (a.compatibleStationIds?.length ?? 0) > 0),
      ),
    [accessories.data],
  );
  const accessoryFree = useFreeStationsForAccessories(
    slot,
    accessoryEntries.map((a) => a.id),
  );

  const policies = useConfig("policies");
  const maxAccessories = accessoryLimit(
    (policies.data?.values as { maxAccessoriesPerBooking?: unknown } | undefined)?.maxAccessoriesPerBooking,
  );

  const stationOptions = useMemo(() => {
    const bundleOptions = (free.data?.bundles ?? []).map((b) => ({
      value: bundleValue(b.id),
      label: `${b.name}`,
      hint: `Bundle · ${b.playerCount} players`,
    }));
    const plain = (free.data?.stations ?? []).map((s) => ({
      value: stationValue(s.id),
      label: s.name,
      hint: `Up to ${s.capacity} players`,
    }));
    const linked = accessoryEntries.flatMap((a, i) =>
      (accessoryFree[i]?.data?.stations ?? []).map((s) => ({
        value: accessoryValue(a.id, s.id),
        label: `${a.name} on ${s.name}`,
        hint: "Accessory included",
      })),
    );
    return [...plain, ...bundleOptions, ...linked];
  }, [free.data, accessoryEntries, accessoryFree]);

  const freeStations = free.data?.stations ?? [];
  const bundle = v.bundleId ? (free.data?.bundles ?? []).find((b) => b.id === v.bundleId) : undefined;
  const station =
    freeStations.find((s) => s.id === v.stationId) ??
    stations.data?.items.find((s) => s.id === v.stationId);
  const memberStations = bundle
    ? bundle.stationIds.map((id) => stations.data?.items.find((s) => s.id === id))
    : [];
  const stationCapacity = bundle ? bundle.playerCount : station?.capacity;
  const chosenName = bundle?.name ?? station?.name;

  const linkedAccessory = (v.accessoryIds ?? []).find((id) =>
    stationOptions.some((o) => o.value === accessoryValue(id, v.stationId)),
  );
  const selectedValue = v.bundleId
    ? bundleValue(v.bundleId)
    : v.stationId
      ? linkedAccessory
        ? accessoryValue(linkedAccessory, v.stationId)
        : stationValue(v.stationId)
      : "";
  const stationStillFree = v.bundleId
    ? stationOptions.some((o) => o.value === bundleValue(v.bundleId))
    : !v.stationId ||
      stationOptions.some(
        (o) => o.value === stationValue(v.stationId) || o.value.endsWith(`:${v.stationId}`),
      );

  useEffect(() => {
    if (step === 1 && free.data && (v.stationId || v.bundleId) && !stationStillFree) {
      form.setValue("stationId", "");
      form.setValue("bundleId", "");
      form.setValue("gameId", "");
      form.setValue("accessoryIds", []);
    }
  }, [step, free.data, v.stationId, v.bundleId, stationStillFree, form]);

  const usedStations = (bundle ? memberStations : [station]).filter(
    (x): x is NonNullable<typeof x> => Boolean(x),
  );
  const compatibleGames = (games.data?.items ?? []).filter(
    (g) => g.status === "active" && usedStations.every((st) => fitsStation(g, st)),
  );
  const bundleAllowsAccessory = bundle
    ? bundleDefs.data?.items.find((b) => b.id === bundle.id)?.allowAccessory ?? bundle.allowAccessory !== false
    : true;
  const accessoriesAllowed = maxAccessories > 0 && bundleAllowsAccessory;
  const chosenGame = compatibleGames.find((g) => g.id === v.gameId);
  const compatibleAccessories = accessoriesAllowed
    ? (accessories.data?.items ?? []).filter(
        (a) =>
          a.status === "active" &&
          a.stockTotal > 0 &&
          usedStations.every((st) => fitsStation(a, st)) &&
          gameAcceptsAccessory(chosenGame, a.id),
      )
    : [];

  useEffect(() => {
    const chosen = v.accessoryIds ?? [];
    const keep = chosen.filter((id) => gameAcceptsAccessory(chosenGame, id));
    if (keep.length !== chosen.length) form.setValue("accessoryIds", keep);
  }, [chosenGame, v.accessoryIds, form]);

  useEffect(() => {
    const need = chosenGame?.compatibleAccessoryIds ?? [];
    if (!need.length || (v.accessoryIds ?? []).some((id) => need.includes(id))) return;
    const pick = compatibleAccessories.find((a) => need.includes(a.id));
    if (pick) form.setValue("accessoryIds", [pick.id]);
  }, [chosenGame, v.accessoryIds, compatibleAccessories, form]);

  useEffect(() => {
    if (step === 1 && (v.stationId || v.bundleId) && !v.gameId && compatibleGames.length === 1) {
      form.setValue("gameId", compatibleGames[0].id);
    }
  }, [step, v.stationId, v.bundleId, v.gameId, compatibleGames, form]);

  const players = Number(v.players);
  const playersOk =
    Number.isInteger(players) && players >= 1 && (stationCapacity === undefined || players <= stationCapacity);

  const quoteMutation = useMutation({
    mutationFn: (_key: string) =>
      api.quotes.create(venueId, {
        customerId: v.customerId,
        ...(v.bundleId ? { bundleId: v.bundleId } : { stationId: v.stationId }),
        players,
        ...(v.gameId === OTHER_GAME ? { gameChoice: OTHER_GAME } : { gameId: v.gameId }),
        ...((v.accessoryIds ?? []).length ? { accessoryIds: v.accessoryIds } : {}),
        startAt: startIso!,
        durationMinutes: durationNum,
        ...(parseRewardMinutes(v.rewardMinutes ?? "").minutes
          ? { rewardSelection: String(parseRewardMinutes(v.rewardMinutes ?? "").minutes) }
          : {}),
        ...(v.walkIn ? { walkIn: true } : {}),
      }),
    onSuccess: (q, k) => setQuoteState({ key: k, quote: q }),
  });

  const quoteReady =
    step === 1 &&
    Boolean(
      v.customerId &&
        (v.stationId || v.bundleId) &&
        v.gameId &&
        startIso &&
        durationOk &&
        playersOk &&
        stationStillFree,
    );
  const quoteKey = JSON.stringify([
    quoteReady,
    v.customerId,
    v.stationId,
    v.bundleId,
    v.gameId,
    v.accessoryIds,
    players,
    startIso,
    v.duration,
    v.rewardMinutes,
    v.walkIn,
  ]);
  const { mutate: askQuote } = quoteMutation;
  const quote = quoteState && quoteState.key === quoteKey ? quoteState.quote : null;

  useEffect(() => {
    if (!quoteReady) return;
    const t = setTimeout(() => askQuote(quoteKey), 300);
    return () => clearTimeout(t);
  }, [quoteKey, quoteReady, askQuote]);

  const create = useVenueMutation({
    intent: "booking.create",
    mutationFn: (
      c,
      vars: {
        quote: Quote;
        paymentMethod: PaymentMethod;
        walkIn: boolean;
        paidNowMinor: string | null;
        utr: string | null;
      },
    ) =>
      c.api.bookings.create(
        c.venueId,
        {
          quoteId: vars.quote.quoteId,
          paymentMethod: vars.paymentMethod,
          expectedQuoteTotal: vars.quote.total,
          ...(vars.paidNowMinor ? { amountPaidMinor: vars.paidNowMinor } : {}),
          ...(vars.utr ? { utr: vars.utr } : {}),
          ...(vars.walkIn ? { walkIn: true } : {}),
        },
        { idempotencyKey: c.idempotencyKey },
      ),
  });

  const { checkIn } = useBookingMutations();
  const quoteExpired = useExpired(quote?.expiresAt);
  const result = create.data;
  const created = useBooking(result?.booking.id);
  const liveState = created.data?.booking.state ?? result?.booking.state;

  useEffect(() => {
    onResultChange(Boolean(result));
  }, [result, onResultChange]);

  const goTo = (n: number) => {
    setStepError(null);
    if (n === 1 && form.getValues("walkIn")) {
      form.setValue("start", isoToZonedLocal(new Date().toISOString(), venue.timezone));
    }
    setStep(n);
  };

  const pickCustomer = (c: Customer) => {
    setCustomer(c);
    form.setValue("customerId", c.id, { shouldValidate: true });
    goTo(1);
  };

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
    const paid =
      values.paymentMethod === "cash"
        ? checkPaidNow(values.paidNow, quote.total.amountMinor)
        : values.paidNow.trim() === ""
          ? { minor: null }
          : { minor: null, error: "A part payment is for cash only. Choose Cash or leave this empty" };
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
          if (
            values.walkIn &&
            r.booking.state === "confirmed" &&
            r.booking.permittedActions.includes("check_in")
          ) {
            try {
              await checkIn.mutateAsync({
                booking: r.booking,
                actualArrivalAt: new Date().toISOString(),
              });
              toast({
                title: "Session started",
                description: `${r.booking.customerName} is on ${r.booking.stationName}`,
                tone: "success",
              });
            } catch {
              toast({
                title: "Booked, but the session did not start",
                description: "Open the booking and press Check in once the station is free.",
                tone: "warning",
              });
            }
          }
          if (r.booking.state === "pending_payment") {
            return;
          }
          router.replace(values.walkIn ? "/(tabs)" : "/(tabs)/bookings");
        },
      },
    );
  });

  if (result) {
    const awaitingUpi = liveState === "pending_payment" && bookedWith === "upi";
    return (
      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}>
        <Card>
          <Text style={[styles.resultTitle, { color: theme.foreground }]}>Booking created</Text>
          <View style={styles.statusRow}>
            <Text style={[styles.body, { color: theme.foregroundMuted }]}>Status:</Text>
            {liveState ? <StatusBadge kind="booking" value={liveState} /> : null}
          </View>

          {awaitingUpi ? (
            <>
              <Text style={[styles.boldBody, { color: theme.foreground }]}>
                Awaiting payment confirmation
              </Text>
              <Text style={[styles.body, { color: theme.foregroundMuted }]}>
                The UPI payment is not confirmed yet. Confirm it with the UTR from the bank app, here or later from the booking page.
                {result.hold ? ` The station is held until ${formatInstant(result.hold.expiresAt, venue.timezone)}.` : ""}
              </Text>
              <Button icon="confirm" label="Confirm payment" onPress={() => setConfirming(true)} />
              {confirming ? (
                <ConfirmPaymentModal
                  bookingId={result.booking.id}
                  visible
                  onClose={() => setConfirming(false)}
                  onDone={() => void created.refetch()}
                />
              ) : null}
            </>
          ) : null}

          {liveState === "pending_payment" && result.hold && !awaitingUpi ? (
            <>
              <HoldCountdown
                expiresAt={result.hold.expiresAt}
                onExpired={() => void created.refetch()}
              />
              <Text style={[styles.body, { color: theme.foregroundMuted }]}>
                Waiting for the payment provider. This page does not confirm the booking; the status above comes from the server.
              </Text>
              <Button
                icon="refresh"
                variant="secondary"
                label="Refresh status"
                loading={created.isFetching}
                onPress={() => void created.refetch()}
              />
            </>
          ) : null}

          {liveState === "expired" ? (
            <Text style={[styles.body, { color: theme.tones.danger.fg }]}>
              The hold expired and the booking was not confirmed.
            </Text>
          ) : null}

          <View style={styles.resultActions}>
            <Button
              icon="bookings"
              variant="secondary"
              label="Back to bookings"
              onPress={() => router.replace("/(tabs)/bookings")}
            />
            <Button icon="calendarAdd" variant="secondary" label="New booking" onPress={onNew} />
          </View>
        </Card>
      </ScrollView>
    );
  }

  const bookingConflict =
    create.error instanceof ApiError &&
    ["STATION_CONFLICT", "REWARD_BALANCE_CONFLICT", "HOLD_EXPIRED"].includes(create.error.code);
  const paymentOptions = methods.map((m) => ({ value: m, label: METHOD_LABEL[m] }));

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      style={styles.flex}
    >
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: step === 1 ? 110 : insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
      >
        <Card>
          {step === 0 ? (
            <CustomerPicker onPick={pickCustomer} error={errors.customerId?.message} />
          ) : (
            <View style={styles.section}>
              <View style={styles.customerBar}>
                <Text style={[styles.body, { color: theme.foreground }]}>
                  Customer: <Text style={styles.bold}>{customer?.name ?? "Selected customer"}</Text>
                </Text>
                <Pressable onPress={() => goTo(0)}>
                  <Text style={[styles.link, { color: theme.primaryText }]}>Change</Text>
                </Pressable>
              </View>

              <FormField label="Duration" error={errors.duration?.message} required>
                <ChoiceGroup
                  accessibilityLabel="Duration"
                  value={String(v.duration)}
                  onChange={(x) => form.setValue("duration", Number(x), { shouldValidate: true })}
                  options={[30, 60, 90, 120].map((m) => ({
                    value: String(m),
                    label: m === 60 ? "1 hr" : m === 120 ? "2 hrs" : `${m} min`,
                  }))}
                />
                <Input
                  value={String(v.duration ?? "")}
                  onChangeText={(t) => {
                    const n = Number(t);
                    form.setValue("duration", t === "" ? 0 : n, { shouldValidate: true });
                  }}
                  keyboardType="number-pad"
                  placeholder="Custom minutes (15–720)"
                />
              </FormField>

              {v.walkIn && !customStart ? (
                <View style={styles.inlineRow}>
                  <Text style={[styles.body, { color: theme.foregroundMuted }]}>Starts now.</Text>
                  <Pressable onPress={() => setCustomStart(true)}>
                    <Text style={[styles.link, { color: theme.primaryText }]}>Change start time</Text>
                  </Pressable>
                </View>
              ) : (
                <Controller
                  control={form.control}
                  name="start"
                  render={({ field: { onChange, value } }) => (
                    <FormField
                      label="Start"
                      help={`Venue time (${venue.timezone}). A start within 15 minutes is a walk-in.`}
                      error={errors.start?.message}
                      required
                    >
                      <VenueDateTimePicker
                        label="Start"
                        value={value}
                        onChange={onChange}
                        timeZone={venue.timezone}
                      />
                    </FormField>
                  )}
                />
              )}

              <FormField
                label="Station"
                error={errors.stationId?.message}
                help={
                  free.data && stationOptions.length === 0
                    ? free.data.reason === "outside_hours"
                      ? "The venue is closed at that time."
                      : "No station is free for that time and duration."
                    : "Only stations that are free for the whole time are listed."
                }
                required
              >
                <ChoiceGroup
                  accessibilityLabel="Station"
                  tile
                  value={selectedValue}
                  onChange={chooseStation}
                  options={stationOptions}
                />
              </FormField>
              <ActionError error={free.error} />

              {v.stationId || v.bundleId ? (
                <Controller
                  control={form.control}
                  name="gameId"
                  render={({ field }) => (
                    <FormField
                      label="Game"
                      error={errors.gameId?.message}
                      help="Pick Other if the game will change during the session (plain station rate)."
                      required
                    >
                      <ChoiceGroup
                        accessibilityLabel="Game"
                        tile
                        value={field.value}
                        onChange={field.onChange}
                        options={[
                          ...compatibleGames.map((g) => ({ value: g.id, label: g.name })),
                          {
                            value: OTHER_GAME,
                            label: OTHER_GAME_LABEL,
                            hint: "Plain station rate",
                          },
                        ]}
                      />
                    </FormField>
                  )}
                />
              ) : null}

              <Controller
                control={form.control}
                name="players"
                render={({ field: { onChange, value } }) => (
                  <FormField
                    label="Number of players"
                    error={errors.players?.message}
                    help={
                      bundle
                        ? `${bundle.name} is priced for ${bundle.playerCount} players.`
                        : station && stationCapacity
                          ? `${station.name} fits up to ${stationCapacity} players.`
                          : undefined
                    }
                    required
                  >
                    <Input
                      value={String(value ?? "")}
                      onChangeText={(t) => onChange(t === "" ? 0 : Number(t.replace(/\D/g, "")))}
                      keyboardType="number-pad"
                      editable={!bundle}
                    />
                  </FormField>
                )}
              />

              {stationCapacity !== undefined && players > stationCapacity ? (
                <Text style={[styles.errText, { color: theme.tones.danger.fg }]}>
                  {chosenName} fits at most {stationCapacity} players
                </Text>
              ) : null}

              {maxAccessories === 0 ? null : maxAccessories <= 1 ? (
                <Controller
                  control={form.control}
                  name="accessoryIds"
                  render={({ field }) => (
                    <FormField
                      label="Accessory (at most one unit)"
                      error={errors.accessoryIds?.message}
                      help={
                        !bundleAllowsAccessory
                          ? "This bundle does not allow accessories."
                          : "Accessories that fit the chosen station and are in stock."
                      }
                    >
                      <SelectModal
                        title="Accessory"
                        value={(field.value ?? [])[0] ?? NONE}
                        onValueChange={(val) => field.onChange(val === NONE ? [] : [val])}
                        options={[
                          { value: NONE, label: "No accessory" },
                          ...compatibleAccessories.map((a) => ({ value: a.id, label: a.name })),
                        ]}
                      />
                    </FormField>
                  )}
                />
              ) : (
                <FormField
                  label={`Accessories (up to ${maxAccessories})`}
                  help={
                    compatibleAccessories.length === 0
                      ? !bundleAllowsAccessory
                        ? "This bundle does not allow accessories."
                        : "No accessories fit the chosen station."
                      : undefined
                  }
                >
                  <View style={styles.accList}>
                    {compatibleAccessories.map((a) => {
                      const on = (v.accessoryIds ?? []).includes(a.id);
                      const full = !on && (v.accessoryIds ?? []).length >= maxAccessories;
                      return (
                        <Pressable
                          key={a.id}
                          disabled={full}
                          onPress={() =>
                            form.setValue(
                              "accessoryIds",
                              toggleAccessory(form.getValues("accessoryIds") ?? [], a.id, !on, maxAccessories),
                            )
                          }
                          style={[
                            styles.accItem,
                            {
                              borderColor: on ? theme.primary : theme.border,
                              backgroundColor: on ? theme.primarySubtle : theme.surfaceMuted,
                              opacity: full ? 0.45 : 1,
                            },
                          ]}
                        >
                          <Text style={[styles.accText, { color: on ? theme.primaryText : theme.foreground }]}>
                            {a.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </FormField>
              )}

              <View style={styles.quoteSection}>
                {quoteMutation.isPending ? (
                  <Text style={[styles.body, { color: theme.foregroundMuted }]}>
                    Getting the price from the server...
                  </Text>
                ) : null}
                <ActionError error={quoteMutation.error} />
                {quote ? (
                  <View style={[styles.quoteBox, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                    {quote.lines.map((l) => (
                      <View key={l.label} style={styles.kvRow}>
                        <Text style={[styles.body, { color: theme.foregroundMuted }]}>{l.label}</Text>
                        <Text style={[styles.quoteAmount, { color: theme.foreground }]}>
                          {formatMoney(l.amount)}
                        </Text>
                      </View>
                    ))}
                    <View style={[styles.kvRow, styles.totalRow, { borderTopColor: theme.border }]}>
                      <Text style={[styles.boldBody, { color: theme.foreground }]}>Total</Text>
                      <Text style={[styles.boldAmount, { color: theme.foreground }]}>
                        {formatMoney(quote.total)}
                      </Text>
                    </View>
                    {quote.eligibleBenefits.length ? (
                      <Text style={[styles.body, { color: theme.foreground }]}>
                        Benefits applied: {quote.eligibleBenefits.join(", ")}
                      </Text>
                    ) : null}
                    <QuoteBenefits
                      quote={quote}
                      rewardRequested={Boolean(parseRewardMinutes(v.rewardMinutes ?? "").minutes)}
                    />
                    <Text style={[styles.hint, { color: theme.foregroundSubtle }]}>
                      {chosenName}, {formatInstant(startIso ?? "", venue.timezone)}, {String(v.duration)} min. Quote valid until{" "}
                      {formatInstant(quote.expiresAt, venue.timezone, { timeStyle: "short" })}.
                    </Text>
                    {quoteExpired ? (
                      <Text style={[styles.errText, { color: theme.tones.danger.fg }]}>
                        This quote expired. Request a new one.
                      </Text>
                    ) : null}
                  </View>
                ) : !quoteMutation.isPending ? (
                  <Text style={[styles.hint, { color: theme.foregroundSubtle }]}>
                    The price appears once the station, game and time are chosen.
                  </Text>
                ) : null}

                {quoteExpired ? (
                  <Button
                    icon="refresh"
                    variant="secondary"
                    label="Refresh quote"
                    loading={quoteMutation.isPending}
                    onPress={() => askQuote(quoteKey)}
                  />
                ) : null}
              </View>

              <Controller
                control={form.control}
                name="paymentMethod"
                render={({ field }) => (
                  <FormField
                    label="Payment method"
                    error={errors.paymentMethod?.message}
                    help={
                      field.value === "upi"
                        ? v.walkIn
                          ? "Enter the UTR below: the payment is confirmed and the session starts now."
                          : "Enter the UTR to confirm now, or leave it empty and confirm later."
                        : undefined
                    }
                    required
                  >
                    <ChoiceGroup
                      accessibilityLabel="Payment method"
                      value={field.value}
                      onChange={field.onChange}
                      options={paymentOptions}
                    />
                  </FormField>
                )}
              />

              {v.paymentMethod === "upi" ? (
                <Controller
                  control={form.control}
                  name="utr"
                  render={({ field: { onChange, value } }) => (
                    <FormField
                      label="UTR"
                      help="The bank reference of the UPI transfer, 6 to 30 letters or digits."
                      error={errors.utr?.message}
                      required={v.walkIn}
                    >
                      <Input
                        value={value}
                        onChangeText={onChange}
                        autoCapitalize="characters"
                        autoCorrect={false}
                        error={Boolean(errors.utr)}
                      />
                    </FormField>
                  )}
                />
              ) : null}

              <Pressable
                accessibilityRole="button"
                onPress={() => setExtrasOpen((o) => !o)}
                style={[styles.collapseHeader, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}
              >
                <Text style={[styles.collapseTitle, { color: theme.foreground }]}>
                  Rewards and part payment
                </Text>
                <Icon
                  name={extrasOpen ? "chevronDown" : "chevronRight"}
                  size={18}
                  color={theme.foregroundMuted}
                />
              </Pressable>

              {extrasOpen ? (
                <View style={styles.section}>
                  <Controller
                    control={form.control}
                    name="rewardMinutes"
                    render={({ field: { onChange, value } }) => (
                      <FormField
                        label="Reward minutes to use"
                        error={errors.rewardMinutes?.message}
                        help={
                          rewards.data
                            ? `Available: ${rewards.data.availableMinutes} min. Leave blank to use none.`
                            : "Leave blank to use none. The server shows the result in the quote."
                        }
                      >
                        <Input value={value} onChangeText={onChange} keyboardType="number-pad" />
                      </FormField>
                    )}
                  />
                  {quote ? (
                    <Text style={[styles.body, { color: theme.foreground }]}>
                      Total to pay: <Text style={styles.bold}>{formatMoney(quote.total)}</Text>
                    </Text>
                  ) : null}
                  <Controller
                    control={form.control}
                    name="paidNow"
                    render={({ field: { onChange, value } }) => (
                      <FormField
                        label="Amount to pay now"
                        error={errors.paidNow?.message}
                        help="Leave empty to pay the full total. A smaller amount is a part payment (cash only)."
                      >
                        <Input value={value} onChangeText={onChange} keyboardType="decimal-pad" />
                      </FormField>
                    )}
                  />
                  {quote && paidPreview(v.paidNow ?? "", quote) ? (
                    <Text style={[styles.body, { color: theme.foreground }]}>
                      Remaining due after this payment:{" "}
                      <Text style={styles.bold}>{paidPreview(v.paidNow ?? "", quote)}</Text>
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {v.customerId ? <WizardDues customerId={v.customerId} /> : null}
              <ActionError error={create.error} />
              {bookingConflict ? (
                <Text style={[styles.hint, { color: theme.foregroundMuted }]}>
                  Change the time or the station above, then book again.
                </Text>
              ) : null}
              {stepError ? (
                <View style={[styles.errBox, { backgroundColor: theme.tones.danger.bg, borderColor: theme.tones.danger.border + "66" }]}>
                  <Text style={[styles.errText, { color: theme.tones.danger.fg }]}>{stepError}</Text>
                </View>
              ) : null}
            </View>
          )}
        </Card>
      </ScrollView>

      {step === 1 ? (
        <View
          style={[
            styles.stickyFooter,
            {
              backgroundColor: theme.surface,
              borderTopColor: theme.border,
              paddingBottom: Math.max(insets.bottom, 12),
            },
          ]}
        >
          <View>
            <Text style={[styles.hint, { color: theme.foregroundSubtle }]}>Total</Text>
            <Text style={[styles.footerTotal, { color: theme.foreground }]}>
              {quote ? formatMoney(quote.total) : "—"}
            </Text>
          </View>
          <Button
            size="lg"
            icon={v.walkIn ? "play" : "calendarAdd"}
            label={v.walkIn ? "Start session" : "Book"}
            loading={create.isPending || checkIn.isPending}
            disabled={!quote || quoteExpired}
            onPress={() => void book()}
          />
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

export function NewBookingScreen({ initialStationId }: { initialStationId?: string }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [run, setRun] = useState(0);
  const [step, setStep] = useState(0);
  const [hasResult, setHasResult] = useState(false);

  const handleBack = useCallback(() => {
    if (!hasResult && step > 0) {
      setStep(0);
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)");
    }
  }, [hasResult, step, router]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!hasResult && step > 0) {
        setStep(0);
        return true;
      }
      if (router.canGoBack()) return false;
      router.replace("/(tabs)");
      return true;
    });
    return () => sub.remove();
  }, [hasResult, step, router]);

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <View
        style={[
          styles.topBar,
          {
            paddingTop: insets.top,
            height: insets.top + 56,
            backgroundColor: theme.surface,
            borderBottomColor: theme.border,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={!hasResult && step > 0 ? "Back to customer selection" : "Back to fast home"}
          onPress={handleBack}
          style={styles.backBtn}
        >
          <Icon name="chevronLeft" size={22} color={theme.foreground} />
          <Text style={[styles.topTitle, { color: theme.foreground }]}>New booking</Text>
        </Pressable>
      </View>

      <WizardInner
        key={run}
        initialStationId={initialStationId}
        step={step}
        setStep={setStep}
        onResultChange={setHasResult}
        onNew={() => {
          setStep(0);
          setHasResult(false);
          setRun((n) => n + 1);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    paddingRight: 12,
  },
  topTitle: { fontSize: 17, fontWeight: "700" },
  scroll: { padding: spacing.lg, gap: 14 },
  section: { gap: 14 },
  custList: { gap: 8 },
  custRow: {
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  custName: { fontSize: 15, fontWeight: "600", flex: 1 },
  custPhone: { fontSize: 13, fontVariant: ["tabular-nums"] },
  emptyMatch: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "dashed",
    padding: 12,
    gap: 10,
  },
  customerBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  inlineRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  body: { fontSize: 14, lineHeight: 20 },
  boldBody: { fontSize: 15, fontWeight: "700" },
  bold: { fontWeight: "700" },
  link: { fontSize: 14, fontWeight: "600", textDecorationLine: "underline" },
  hint: { fontSize: 12, lineHeight: 17 },
  accList: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  accItem: { borderRadius: radius.md, borderWidth: 1.5, paddingHorizontal: 12, paddingVertical: 10 },
  accText: { fontSize: 13, fontWeight: "600" },
  quoteSection: { gap: 8 },
  quoteBox: { borderRadius: radius.md, borderWidth: 1, padding: 12, gap: 8 },
  kvRow: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  totalRow: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  quoteAmount: { fontSize: 14, fontVariant: ["tabular-nums"] },
  boldAmount: { fontSize: 16, fontWeight: "800", fontVariant: ["tabular-nums"] },
  collapseHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  collapseTitle: { fontSize: 14, fontWeight: "600" },
  errBox: { borderRadius: radius.md, borderWidth: 1, padding: 12 },
  errText: { fontSize: 13, fontWeight: "600" },
  stickyFooter: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: spacing.lg,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  footerTotal: { fontSize: 22, fontWeight: "800", fontVariant: ["tabular-nums"] },
  resultTitle: { fontSize: 20, fontWeight: "800" },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  resultActions: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
});

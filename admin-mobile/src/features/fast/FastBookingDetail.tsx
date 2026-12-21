import { useRouter } from "expo-router";
import { useCallback, useEffect, type ReactNode } from "react";
import { BackHandler, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Card } from "@/components/ui/Card";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Icon } from "@/design-system/icons";
import { radius, spacing, useTheme } from "@/design-system/theme";
import { BookingBarPanel } from "@/features/bar/BookingBarPanel";
import { BookingActions } from "@/features/bookings/BookingActions";
import { BookingPaymentSummary } from "@/features/bookings/BookingPaymentSummary";
import { BookingStatusBadges } from "@/features/bookings/BookingStatusBadges";
import { UnpaidBadge } from "@/features/bookings/UnpaidBadge";
import { SessionClock } from "@/features/live-floor/FloorTimers";
import { useFloorClock } from "@/features/live-floor/use-floor-clock";
import { useVenue } from "@/lib/auth/session";
import { formatDuration, formatInstant, formatMoney, formatMoneyOrNone } from "@/lib/formatting";
import { useBooking, useLiveFloor } from "@/lib/query/hooks";
import { QuickStart, canQuickStart } from "./QuickStart";

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { borderBottomColor: theme.border }]}>
      <Text style={[styles.rowLabel, { color: theme.foregroundMuted }]}>{label}</Text>
      <View style={styles.rowValueWrap}>
        {typeof children === "string" || typeof children === "number" ? (
          <Text style={[styles.rowValue, { color: theme.foreground }]}>{children}</Text>
        ) : (
          children
        )}
      </View>
    </View>
  );
}

export function FastBookingDetail({ id }: { id: string }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const venue = useVenue();
  const q = useBooking(id);
  const isLive = q.data?.booking.state === "live";
  const floor = useLiveFloor({ enabled: isLive });
  const serverNow = useFloorClock(floor.data?.at, floor.dataUpdatedAt);
  const fmt = (iso: string) =>
    formatInstant(iso, venue.timezone, { timeStyle: "short", dateStyle: "medium" });

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/(tabs)/bookings");
    }
  }, [router]);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (router.canGoBack()) return false;
      router.replace("/(tabs)/bookings");
      return true;
    });
    return () => sub.remove();
  }, [router]);

  const topBar = (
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
        accessibilityLabel="Back to bookings"
        onPress={handleBack}
        style={styles.backBtn}
      >
        <Icon name="chevronLeft" size={22} color={theme.foreground} />
        <Text style={[styles.topTitle, { color: theme.foreground }]} numberOfLines={1}>
          Booking details
        </Text>
      </Pressable>
    </View>
  );

  if (q.isPending) {
    return (
      <View style={[styles.root, { backgroundColor: theme.background }]}>
        {topBar}
        <View style={styles.pad}>
          <LoadingState label="Loading booking" />
        </View>
      </View>
    );
  }

  if (q.error) {
    return (
      <View style={[styles.root, { backgroundColor: theme.background }]}>
        {topBar}
        <View style={styles.pad}>
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </View>
      </View>
    );
  }

  const { booking: b, quote, session, payments, shifts } = q.data;

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      {topBar}
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 28 }]}
        refreshControl={
          <RefreshControl
            refreshing={q.isRefetching && !q.isPending}
            onRefresh={() => {
              void q.refetch();
              if (isLive) void floor.refetch();
            }}
          />
        }
      >
        <View style={styles.hero}>
          <View style={styles.heroText}>
            <Text style={[styles.title, { color: theme.foreground }]}>{b.customerName}</Text>
            <Text style={[styles.subtitle, { color: theme.foregroundMuted }]}>
              {b.stationName}
              {b.gameName ? `, ${b.gameName}` : ""}, {b.players}{" "}
              {b.players === 1 ? "player" : "players"}
            </Text>
            {b.reference ? (
              <Text style={[styles.refText, { color: theme.foregroundSubtle }]}>
                Ref {b.reference}
              </Text>
            ) : null}
          </View>
          <View style={styles.badgesWrap}>
            <BookingStatusBadges booking={b} />
          </View>
        </View>

        {b.state === "live" && serverNow !== null ? (
          <Card accent="primary">
            <SessionClock
              label={`${b.stationName} session`}
              startedAt={session?.startedAt ?? null}
              fallbackStartAt={b.currentStartAt}
              endsAt={b.currentEndAt}
              nowMs={serverNow}
            />
          </Card>
        ) : null}

        <View style={styles.actions}>
          {canQuickStart(b) ? <QuickStart booking={b} label="Start session" /> : null}
          <BookingActions booking={b} session={session} exclude={["check_in"]} />
          {b.permittedActions.length === 0 ? (
            <Text style={[styles.muted, { color: theme.foregroundSubtle }]}>
              No actions are available in this state.
            </Text>
          ) : null}
        </View>

        <BookingBarPanel bookingId={b.id} state={b.state} />

        <Card>
          <Text style={[styles.sectionTitle, { color: theme.foreground }]}>Payment</Text>
          <View>
            <DetailRow label="Total">{formatMoneyOrNone(b.total)}</DetailRow>
            {b.state === "live" && b.due ? (
              <DetailRow label="Unpaid">
                <UnpaidBadge due={b.due} />
              </DetailRow>
            ) : null}
            {b.payment?.status === "awaiting_confirmation" ? (
              <DetailRow label="Payment">Awaiting confirmation</DetailRow>
            ) : (
              <BookingPaymentSummary bookingId={b.id} Row={DetailRow} />
            )}
            {!b.payment?.utr && b.payment?.claimedUtr ? (
              <DetailRow label="UTR from customer">{b.payment.claimedUtr}</DetailRow>
            ) : null}
            {b.includedMinutes ? (
              <DetailRow label="Membership minutes">{formatDuration(b.includedMinutes)}</DetailRow>
            ) : null}
            {b.rewardMinutes ? (
              <DetailRow label="Reward minutes">{formatDuration(b.rewardMinutes)}</DetailRow>
            ) : null}
          </View>

          {quote ? (
            <View style={[styles.subList, { borderTopColor: theme.border }]}>
              {quote.lines.map((l) => (
                <View key={l.label} style={styles.lineRow}>
                  <Text style={[styles.muted, { color: theme.foregroundMuted }]}>{l.label}</Text>
                  <Text style={[styles.rowValue, { color: theme.foreground }]}>
                    {formatMoney(l.amount)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          {payments && payments.length > 0 ? (
            <View style={[styles.subList, { borderTopColor: theme.border }]}>
              {payments.map((p) => (
                <View key={p.id} style={styles.lineRow}>
                  <Text style={[styles.rowValue, { color: theme.foreground }]}>
                    {p.method.toUpperCase()} {formatMoney(p.amount)}
                  </Text>
                  <StatusBadge kind="payment" value={p.status} />
                </View>
              ))}
            </View>
          ) : null}
        </Card>

        <Card>
          <Text style={[styles.sectionTitle, { color: theme.foreground }]}>Time</Text>
          <View>
            <DetailRow label="Booked">{fmt(b.currentStartAt)}</DetailRow>
            <DetailRow label="Ends">
              {formatInstant(b.currentEndAt, venue.timezone, { timeStyle: "short" })}
            </DetailRow>
            <DetailRow label="Duration">{formatDuration(b.durationMinutes)}</DetailRow>
            {session ? (
              <DetailRow label="Started">
                {session.startedAt ? fmt(session.startedAt) : "Not started"}
              </DetailRow>
            ) : null}
            {session?.endedAt ? <DetailRow label="Ended">{fmt(session.endedAt)}</DetailRow> : null}
            {session?.actualMinutes != null ? (
              <DetailRow label="Played">{formatDuration(session.actualMinutes)}</DetailRow>
            ) : null}
            {shifts.length > 0 ? (
              <DetailRow label="Shifted from">{fmt(shifts[shifts.length - 1]!.fromStartAt)}</DetailRow>
            ) : null}
          </View>
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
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
    borderRadius: radius.md,
  },
  topTitle: { fontSize: 17, fontWeight: "700" },
  pad: { padding: spacing.lg },
  scroll: { padding: spacing.lg, gap: 14 },
  hero: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
  },
  heroText: { flex: 1, minWidth: 0, gap: 3 },
  badgesWrap: { flexShrink: 0, maxWidth: "48%" },
  title: { fontSize: 22, fontWeight: "800" },
  subtitle: { fontSize: 14, lineHeight: 20 },
  refText: { fontSize: 12, fontVariant: ["tabular-nums"] },
  actions: { gap: 8 },
  sectionTitle: { fontSize: 16, fontWeight: "700" },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowLabel: { fontSize: 13 },
  rowValueWrap: { flexShrink: 1, alignItems: "flex-end" },
  rowValue: { fontSize: 14, fontWeight: "600", textAlign: "right", fontVariant: ["tabular-nums"] },
  subList: { gap: 8, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  lineRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  muted: { fontSize: 13 },
});

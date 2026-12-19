import { useRouter } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { radius, spacing, useTheme } from "@/design-system/theme";
import { BookingActions } from "@/features/bookings/BookingActions";
import { BookingStateBadge } from "@/features/bookings/BookingStatusBadges";
import { addDays, isoToZonedDate, zonedDateStartIso } from "@/features/bookings/time";
import type { Booking } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoneyOrNone } from "@/lib/formatting";
import { useBookings } from "@/lib/query/hooks";
import { QuickStart, canQuickStart } from "./QuickStart";

const OPEN_STATES = new Set(["live", "confirmed", "pending_payment", "needs_attention"]);

function dayLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  if (date === addDays(today, -1)) return "Yesterday";
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

const BookingCard = memo(function BookingCard({
  booking,
  onOpen,
}: {
  booking: Booking;
  onOpen: (id: string) => void;
}) {
  const theme = useTheme();
  const venue = useVenue();

  return (
    <Card>
      <View style={styles.cardHeader}>
        <View style={styles.info}>
          <Text style={[styles.name, { color: theme.foreground }]} numberOfLines={1}>
            {booking.customerName}
          </Text>
          <Text style={[styles.sub, { color: theme.foregroundSubtle }]} numberOfLines={1}>
            {booking.stationName}
            {booking.gameName ? `, ${booking.gameName}` : ""}
          </Text>
        </View>
        <BookingStateBadge booking={booking} />
      </View>

      <View style={styles.timeRow}>
        <Text style={[styles.timeText, { color: theme.foreground }]}>
          {formatInstant(booking.currentStartAt, venue.timezone, { timeStyle: "short" })}{" "}
          <Text style={[styles.duration, { color: theme.foregroundMuted }]}>
            · {booking.durationMinutes} min
          </Text>
        </Text>
        <Text style={[styles.total, { color: theme.foreground }]}>
          {formatMoneyOrNone(booking.total)}
        </Text>
      </View>

      {canQuickStart(booking) ? <QuickStart booking={booking} label="Start session" /> : null}
      <BookingActions
        booking={booking}
        exclude={["check_in", "shift", "cancel", "no_show", "add_bar_order", "change_game"]}
      />

      <Pressable
        accessibilityRole="button"
        onPress={() => onOpen(booking.id)}
        style={styles.openLink}
      >
        <Text style={[styles.openLinkText, { color: theme.primaryText }]}>Open booking</Text>
      </Pressable>
    </Card>
  );
});

export function FastBookings() {
  const theme = useTheme();
  const venue = useVenue();
  const router = useRouter();
  const today = isoToZonedDate(new Date().toISOString(), venue.timezone);
  const [date, setDate] = useState(today);
  const [onlyOpen, setOnlyOpen] = useState(true);

  const day = useBookings({
    from: zonedDateStartIso(date, venue.timezone),
    to: zonedDateStartIso(addDays(date, 1), venue.timezone),
    limit: 100,
  });

  const items = useMemo(
    () =>
      (day.data?.items ?? [])
        .filter((b) => !onlyOpen || OPEN_STATES.has(b.state))
        .sort((a, b) => a.currentStartAt.localeCompare(b.currentStartAt)),
    [day.data, onlyOpen],
  );

  const onOpen = useCallback(
    (id: string) => {
      router.push(`/bookings/${id}`);
    },
    [router],
  );

  const renderItem = useCallback(
    ({ item }: { item: Booking }) => <BookingCard booking={item} onOpen={onOpen} />,
    [onOpen],
  );

  const header = (
    <View style={styles.headerWrap}>
      <View style={styles.dayRow}>
        <Button
          size="icon"
          variant="secondary"
          icon="chevronLeft"
          accessibilityLabel="Previous day"
          onPress={() => setDate(addDays(date, -1))}
        />
        <Pressable accessibilityRole="button" onPress={() => setDate(today)} style={styles.dayCenter}>
          <Text style={[styles.dayTitle, { color: theme.foreground }]}>{dayLabel(date, today)}</Text>
          <Text style={[styles.dayDate, { color: theme.foregroundSubtle }]}>{date}</Text>
        </Pressable>
        <Button
          size="icon"
          variant="secondary"
          icon="chevronRight"
          accessibilityLabel="Next day"
          onPress={() => setDate(addDays(date, 1))}
        />
      </View>

      <View style={styles.filterRow}>
        <View style={[styles.segment, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          {[
            { v: true, l: "To do" },
            { v: false, l: "All" },
          ].map((o) => {
            const active = onlyOpen === o.v;
            return (
              <Pressable
                key={o.l}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                onPress={() => setOnlyOpen(o.v)}
                style={[
                  styles.segBtn,
                  active && { backgroundColor: theme.primary },
                ]}
              >
                <Text
                  style={[
                    styles.segText,
                    { color: active ? theme.primaryForeground : theme.foregroundMuted },
                  ]}
                >
                  {o.l}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Button icon="add" label="New" onPress={() => router.push("/new")} />
      </View>
    </View>
  );

  return (
    <FlatList
      data={day.isPending || day.error ? [] : items}
      keyExtractor={(b) => b.id}
      renderItem={renderItem}
      ListHeaderComponent={header}
      ListEmptyComponent={
        day.isPending ? (
          <LoadingState label="Loading bookings" />
        ) : day.error ? (
          <ErrorState error={day.error} onRetry={() => void day.refetch()} />
        ) : (
          <EmptyState
            icon="bookings"
            title={onlyOpen ? "Nothing left to do" : "No bookings"}
            description={
              onlyOpen
                ? "Switch to All to see finished and cancelled bookings."
                : "No bookings on this day."
            }
          />
        )
      }
      contentContainerStyle={styles.listContent}
      ItemSeparatorComponent={() => <View style={styles.sep} />}
      refreshControl={
        <RefreshControl
          refreshing={day.isRefetching && !day.isPending}
          onRefresh={() => void day.refetch()}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  listContent: {
    padding: spacing.lg,
    paddingBottom: 28,
  },
  sep: { height: 12 },
  headerWrap: {
    gap: 12,
    marginBottom: 14,
  },
  dayRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  dayCenter: {
    alignItems: "center",
    paddingHorizontal: 12,
  },
  dayTitle: {
    fontSize: 17,
    fontWeight: "700",
  },
  dayDate: {
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  filterRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  segment: {
    flexDirection: "row",
    borderRadius: radius.lg,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segBtn: {
    minHeight: 36,
    paddingHorizontal: 16,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  segText: {
    fontSize: 14,
    fontWeight: "600",
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  info: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 15, fontWeight: "700" },
  sub: { fontSize: 12 },
  timeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  timeText: { fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
  duration: { fontWeight: "400" },
  total: { fontSize: 14, fontWeight: "600", fontVariant: ["tabular-nums"] },
  openLink: {
    alignSelf: "flex-start",
    paddingVertical: 4,
  },
  openLinkText: {
    fontSize: 13,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
});

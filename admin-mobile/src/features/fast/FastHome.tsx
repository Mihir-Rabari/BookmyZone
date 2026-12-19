import { useRouter } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Icon, stationTypeIcon } from "@/design-system/icons";
import { radius, spacing, useTheme } from "@/design-system/theme";
import { NewOrderModal } from "@/features/bar/BarModals";
import { BookingActions } from "@/features/bookings/BookingActions";
import { UnpaidBadge } from "@/features/bookings/UnpaidBadge";
import { StationTimer } from "@/features/live-floor/FloorTimers";
import { useFloorClock } from "@/features/live-floor/use-floor-clock";
import type { LiveFloor, SessionRecord } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant, formatMoney } from "@/lib/formatting";
import { useAttentionCases, useLiveFloor, useSessions } from "@/lib/query/hooks";
import { QuickStart, canQuickStart } from "./QuickStart";

type FloorStation = LiveFloor["stations"][number];

const SESSION_ACTIONS = [
  "check_in",
  "adjust_arrival",
  "complete_session",
  "extend_session",
  "end_early",
  "add_bar_order",
  "change_game",
  "collect_payment",
] as const;

function StatCard({
  label,
  value,
  danger,
  onPress,
}: {
  label: string;
  value: number;
  danger?: boolean;
  onPress?: () => void;
}) {
  const theme = useTheme();
  const content = (
    <View style={[styles.statCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text style={[styles.statLabel, { color: theme.foregroundSubtle }]}>{label}</Text>
      <Text
        style={[
          styles.statValue,
          { color: danger && value > 0 ? theme.tones.danger.fg : theme.foreground },
        ]}
      >
        {value}
      </Text>
    </View>
  );

  if (onPress) {
    return (
      <Pressable accessibilityRole="button" onPress={onPress} style={styles.flex}>
        {content}
      </Pressable>
    );
  }
  return <View style={styles.flex}>{content}</View>;
}

const StationCard = memo(function StationCard({
  station,
  nowMs,
  graceMinutes,
  sessionFor,
  onStartWalkIn,
}: {
  station: FloorStation;
  nowMs: number | null;
  graceMinutes: number;
  sessionFor?: SessionRecord;
  onStartWalkIn: (stationId: string) => void;
}) {
  const theme = useTheme();
  const venue = useVenue();
  const cur = station.currentBooking;
  const up = station.upcomingBooking;

  return (
    <Card accent={station.floorStatus === "live" ? "primary" : undefined}>
      <View style={styles.cardHeader}>
        <View style={styles.stationInfo}>
          <View style={[styles.iconBox, { backgroundColor: theme.surfaceMuted }]}>
            <Icon name={stationTypeIcon(station.stationTypeName)} size={20} color={theme.foregroundMuted} />
          </View>
          <View style={styles.stationText}>
            <Text style={[styles.stationName, { color: theme.foreground }]} numberOfLines={1}>
              {station.stationName}
            </Text>
            <Text style={[styles.stationType, { color: theme.foregroundSubtle }]} numberOfLines={1}>
              {station.stationTypeName}
            </Text>
          </View>
        </View>
        <View style={styles.badges}>
          <StatusBadge kind="floor" value={station.floorStatus} />
          {station.floorStatus === "live" ? <UnpaidBadge due={cur?.due} /> : null}
          {station.attention ? (
            <Badge tone="danger" icon="warning">
              Attention
            </Badge>
          ) : null}
        </View>
      </View>

      <StationTimer s={station} nowMs={nowMs} graceMinutes={graceMinutes} />

      {cur ? (
        <View style={styles.bookingInfo}>
          <Text style={[styles.bodyText, { color: theme.foreground }]}>
            <Text style={styles.bold}>{cur.customerName}</Text>
            <Text style={{ color: theme.foregroundMuted }}>
              {cur.gameName ? `, ${cur.gameName}` : ""}, {cur.players}{" "}
              {cur.players === 1 ? "player" : "players"}
            </Text>
          </Text>
          {station.billTotal ? (
            <Text style={[styles.metaText, { color: theme.foregroundMuted }]}>
              Bill {formatMoney(station.billTotal)}
            </Text>
          ) : null}
        </View>
      ) : null}

      {up ? (
        <Text style={[styles.metaText, { color: theme.foregroundSubtle }]}>
          Next: {up.customerName} at{" "}
          {formatInstant(up.currentStartAt, venue.timezone, { timeStyle: "short" })}
        </Text>
      ) : null}

      {cur ? (
        <View style={styles.actionsWrap}>
          {canQuickStart(cur) ? <QuickStart booking={cur} /> : null}
          <BookingActions
            booking={cur}
            session={sessionFor}
            only={SESSION_ACTIONS}
            exclude={["check_in"]}
          />
        </View>
      ) : station.floorStatus !== "offline" ? (
        <View style={styles.actionsWrap}>
          {up && canQuickStart(up) ? (
            <QuickStart booking={up} label={`Start ${up.customerName.split(" ")[0]} now`} />
          ) : null}
          <Button
            icon="play"
            size="lg"
            fullWidth
            label="Start walk-in"
            onPress={() => onStartWalkIn(station.stationId)}
          />
        </View>
      ) : null}
    </Card>
  );
});

export function FastHome() {
  const router = useRouter();
  const floor = useLiveFloor();
  const live = useSessions({ state: "live", limit: 100 });
  const attention = useAttentionCases({ state: "open", limit: 100 });
  const [ordering, setOrdering] = useState(false);

  const nowMs = useFloorClock(floor.data?.at, floor.dataUpdatedAt);
  const graceMinutes = floor.data?.showupGraceMinutes ?? 10;

  const sessionByBooking = useMemo(
    () => new Map((live.data?.items ?? []).map((x) => [x.bookingId, x])),
    [live.data],
  );

  const stations = useMemo(() => {
    const rank = (s: FloorStation) =>
      s.floorStatus === "live" ? 0 : s.currentBooking ? 1 : s.floorStatus === "offline" ? 3 : 2;
    return [...(floor.data?.stations ?? [])].sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.sessionEndsAt ?? "9").localeCompare(b.sessionEndsAt ?? "9") ||
        a.stationName.localeCompare(b.stationName),
    );
  }, [floor.data]);

  const liveCount = stations.filter((s) => s.floorStatus === "live").length;
  const freeCount = stations.filter((s) => s.floorStatus === "available").length;
  const attentionCount = attention.data?.items.length ?? 0;

  const onRefresh = useCallback(() => {
    void Promise.all([floor.refetch(), live.refetch(), attention.refetch()]);
  }, [floor, live, attention]);

  const onStartWalkIn = useCallback(
    (stationId: string) => {
      router.push({ pathname: "/new", params: { station: stationId } });
    },
    [router],
  );

  const renderItem = useCallback(
    ({ item }: { item: FloorStation }) => (
      <StationCard
        station={item}
        nowMs={nowMs}
        graceMinutes={graceMinutes}
        sessionFor={item.currentBooking ? sessionByBooking.get(item.currentBooking.id) : undefined}
        onStartWalkIn={onStartWalkIn}
      />
    ),
    [nowMs, graceMinutes, sessionByBooking, onStartWalkIn],
  );

  const header = (
    <View style={styles.topSection}>
      <View style={styles.ctaRow}>
        <View style={styles.flex}>
          <Button
            icon="play"
            size="lg"
            fullWidth
            label="Walk-in"
            style={styles.ctaBtn}
            onPress={() => router.push("/new")}
          />
        </View>
        <View style={styles.flex}>
          <Button
            icon="bar"
            size="lg"
            variant="secondary"
            fullWidth
            label="Bar order"
            style={styles.ctaBtn}
            onPress={() => setOrdering(true)}
          />
        </View>
      </View>

      <View style={styles.statsRow}>
        <StatCard label="Live" value={liveCount} />
        <StatCard label="Free" value={freeCount} />
        <StatCard
          label="Attention"
          value={attentionCount}
          danger
          onPress={() => router.push("/(tabs)/attention")}
        />
      </View>
    </View>
  );

  return (
    <>
      <FlatList
        data={floor.isPending || floor.error ? [] : stations}
        keyExtractor={(s) => s.stationId}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListEmptyComponent={
          floor.isPending ? (
            <LoadingState label="Loading stations" />
          ) : floor.error ? (
            <ErrorState error={floor.error} onRetry={() => void floor.refetch()} />
          ) : (
            <EmptyState
              icon="stations"
              title="No stations yet"
              description="Add stations in the full admin console to see them here."
            />
          )
        }
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
        refreshControl={
          <RefreshControl
            refreshing={floor.isRefetching && !floor.isPending}
            onRefresh={onRefresh}
          />
        }
      />
      <NewOrderModal visible={ordering} onClose={() => setOrdering(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  listContent: {
    padding: spacing.lg,
    paddingBottom: 28,
  },
  sep: { height: 12 },
  topSection: {
    gap: 12,
    marginBottom: 14,
  },
  ctaRow: {
    flexDirection: "row",
    gap: 12,
  },
  ctaBtn: {
    minHeight: 54,
  },
  statsRow: {
    flexDirection: "row",
    gap: 8,
  },
  statCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: "500",
  },
  statValue: {
    fontSize: 22,
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  stationInfo: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minWidth: 0,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  stationText: {
    flex: 1,
    minWidth: 0,
  },
  stationName: {
    fontSize: 15,
    fontWeight: "700",
  },
  stationType: {
    fontSize: 12,
  },
  badges: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: 4,
    maxWidth: "48%",
  },
  bookingInfo: {
    gap: 2,
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 20,
  },
  bold: {
    fontWeight: "700",
  },
  metaText: {
    fontSize: 12,
  },
  actionsWrap: {
    gap: 8,
  },
});

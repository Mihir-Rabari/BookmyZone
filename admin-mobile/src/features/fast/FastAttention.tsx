import { useRouter } from "expo-router";
import { memo, useCallback, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { spacing, useTheme } from "@/design-system/theme";
import { CollectDueModal } from "@/features/attention/CollectDueModal";
import { DismissButton } from "@/features/attention/DismissButton";
import { ResolveModal } from "@/features/attention/ResolveModal";
import { ConfirmPaymentModal } from "@/features/bookings/ConfirmPaymentModal";
import { ConfirmMembershipUpiModal } from "@/features/memberships/ConfirmMembershipUpiModal";
import type { AttentionCase } from "@/lib/api/schemas";
import { useVenue } from "@/lib/auth/session";
import { formatInstant } from "@/lib/formatting";
import { useAttentionCases } from "@/lib/query/hooks";

export const KIND_LABEL: Record<AttentionCase["kind"], string> = {
  missed_check_in: "Missed check-in",
  late_arrival: "Late arrival",
  overrun: "Overrun",
  payment_mismatch: "Payment mismatch",
  payment_confirmation: "Payment to confirm",
  dues: "Dues",
  job_dead: "Background job failed",
  membership_upi_unconfirmed: "Membership UPI not confirmed",
  membership_expiring: "Membership expiring",
  payment_for_released_booking: "Payment for a released booking",
  other: "Needs attention",
};

const AttentionCard = memo(function AttentionCard({
  item,
  onConfirmUtr,
  onConfirmPayment,
  onCollectDue,
  onResolve,
  onOpenBooking,
}: {
  item: AttentionCase;
  onConfirmUtr: (membershipId: string) => void;
  onConfirmPayment: (c: AttentionCase) => void;
  onCollectDue: (c: AttentionCase) => void;
  onResolve: (c: AttentionCase) => void;
  onOpenBooking: (bookingId: string) => void;
}) {
  const theme = useTheme();
  const venue = useVenue();

  return (
    <Card accent="danger">
      <View style={styles.meta}>
        <Text style={[styles.eyebrow, { color: theme.tones.danger.fg }]}>
          {KIND_LABEL[item.kind]}
        </Text>
        <Text style={[styles.title, { color: theme.foreground }]}>
          {item.customerName}
          {item.stationName ? ` · ${item.stationName}` : ""}
        </Text>
        <Text style={[styles.time, { color: theme.foregroundSubtle }]}>
          {formatInstant(item.openedAt, venue.timezone, { timeStyle: "short", dateStyle: "medium" })}
        </Text>
      </View>

      <Text style={[styles.summary, { color: theme.foreground }]}>{item.summary}</Text>

      <View style={styles.actions}>
        {item.kind === "membership_upi_unconfirmed" && item.membershipId ? (
          <Button
            icon="confirm"
            size="lg"
            label="Confirm UTR"
            onPress={() => onConfirmUtr(item.membershipId!)}
          />
        ) : item.kind === "membership_expiring" ? null : item.kind === "payment_confirmation" && item.bookingId ? (
          <Button
            icon="confirm"
            size="lg"
            label="Confirm payment"
            onPress={() => onConfirmPayment(item)}
          />
        ) : item.kind === "dues" && item.bookingId ? (
          <Button
            icon="collect"
            size="lg"
            label="Mark collected"
            onPress={() => onCollectDue(item)}
          />
        ) : item.kind === "overrun" ? (
          <DismissButton item={item} />
        ) : (
          <Button
            icon="confirm"
            size="lg"
            label="Resolve"
            onPress={() => onResolve(item)}
          />
        )}

        {item.bookingId ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => onOpenBooking(item.bookingId!)}
            style={styles.openBtn}
          >
            <Text style={[styles.openText, { color: theme.primaryText }]}>Open booking</Text>
          </Pressable>
        ) : null}
      </View>
    </Card>
  );
});

export function FastAttention() {
  const theme = useTheme();
  const router = useRouter();
  const list = useAttentionCases({ state: "open", limit: 50 });
  const [resolving, setResolving] = useState<AttentionCase | null>(null);
  const [collecting, setCollecting] = useState<AttentionCase | null>(null);
  const [confirming, setConfirming] = useState<AttentionCase | null>(null);
  const [confirmingUtr, setConfirmingUtr] = useState<string | null>(null);

  const items = list.data?.items ?? [];

  const onOpenBooking = useCallback(
    (id: string) => {
      router.push(`/bookings/${id}`);
    },
    [router],
  );

  const renderItem = useCallback(
    ({ item }: { item: AttentionCase }) => (
      <AttentionCard
        item={item}
        onConfirmUtr={setConfirmingUtr}
        onConfirmPayment={setConfirming}
        onCollectDue={setCollecting}
        onResolve={setResolving}
        onOpenBooking={onOpenBooking}
      />
    ),
    [onOpenBooking],
  );

  return (
    <>
      <FlatList
        data={list.isPending || list.error ? [] : items}
        keyExtractor={(c) => c.id}
        renderItem={renderItem}
        ListHeaderComponent={
          <Text style={[styles.pageTitle, { color: theme.foreground }]}>Attention</Text>
        }
        ListEmptyComponent={
          list.isPending ? (
            <LoadingState label="Loading cases" />
          ) : list.error ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : (
            <EmptyState
              icon="success"
              title="All clear"
              description="Nothing needs your attention right now."
            />
          )
        }
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
        refreshControl={
          <RefreshControl
            refreshing={list.isRefetching && !list.isPending}
            onRefresh={() => void list.refetch()}
          />
        }
      />

      {confirmingUtr ? (
        <ConfirmMembershipUpiModal
          membershipId={confirmingUtr}
          visible
          onClose={() => setConfirmingUtr(null)}
        />
      ) : null}
      {confirming?.bookingId ? (
        <ConfirmPaymentModal
          bookingId={confirming.bookingId}
          visible
          onClose={() => setConfirming(null)}
        />
      ) : null}
      {collecting?.bookingId ? (
        <CollectDueModal
          item={collecting}
          bookingId={collecting.bookingId}
          visible
          onClose={() => setCollecting(null)}
        />
      ) : null}
      {resolving ? (
        <ResolveModal item={resolving} visible onClose={() => setResolving(null)} />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  listContent: {
    padding: spacing.lg,
    paddingBottom: 28,
  },
  sep: { height: 12 },
  pageTitle: {
    fontSize: 22,
    fontWeight: "800",
    marginBottom: 14,
  },
  meta: { gap: 2 },
  eyebrow: {
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
  },
  time: {
    fontSize: 12,
  },
  summary: {
    fontSize: 14,
    lineHeight: 20,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 12,
  },
  openBtn: {
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  openText: {
    fontSize: 13,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
});

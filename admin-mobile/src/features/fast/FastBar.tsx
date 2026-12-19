import { useCallback, useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { Button } from "@/components/ui/Button";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/States";
import { spacing, useTheme } from "@/design-system/theme";
import { NewOrderModal } from "@/features/bar/BarModals";
import { OrderCard } from "@/features/bar/OrderCard";
import { useBarOrders } from "@/features/bar/hooks";
import type { BarOrder } from "@/lib/api/bar";

export function FastBar() {
  const theme = useTheme();
  const orders = useBarOrders("open");
  const [adding, setAdding] = useState(false);

  const renderItem = useCallback(
    ({ item }: { item: BarOrder }) => <OrderCard order={item} />,
    [],
  );

  return (
    <>
      <FlatList
        data={orders.isPending || orders.error ? [] : orders.data?.items ?? []}
        keyExtractor={(o) => o.id}
        renderItem={renderItem}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.foreground }]}>Bar</Text>
            <Button icon="add" size="lg" label="New order" onPress={() => setAdding(true)} />
          </View>
        }
        ListEmptyComponent={
          orders.isPending ? (
            <LoadingState label="Loading orders" />
          ) : orders.error ? (
            <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />
          ) : (
            <EmptyState
              icon="success"
              title="No orders waiting"
              description="New customer orders show up here by themselves."
            />
          )
        }
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={() => <View style={styles.sep} />}
        refreshControl={
          <RefreshControl
            refreshing={orders.isRefetching && !orders.isPending}
            onRefresh={() => void orders.refetch()}
          />
        }
      />
      <NewOrderModal visible={adding} onClose={() => setAdding(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  listContent: {
    padding: spacing.lg,
    paddingBottom: 28,
  },
  sep: { height: 12 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  title: {
    fontSize: 22,
    fontWeight: "800",
  },
});

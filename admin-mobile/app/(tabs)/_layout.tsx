import { Tabs } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconName } from "@/design-system/icons";
import { radius, useTheme } from "@/design-system/theme";
import { useBarOrders } from "@/features/bar/hooks";
import { FastHeader } from "@/features/fast/FastHeader";
import { useSession } from "@/lib/auth/session";
import { useAttentionCases } from "@/lib/query/hooks";

function TabIcon({
  icon,
  focused,
  count = 0,
  badgeTone = "primary",
}: {
  icon: IconName;
  focused: boolean;
  count?: number;
  badgeTone?: "danger" | "primary";
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.pill,
        focused && { backgroundColor: theme.primarySubtle },
      ]}
    >
      <Icon name={icon} size={20} color={focused ? theme.primaryText : theme.foregroundMuted} />
      {count > 0 ? (
        <View
          style={[
            styles.badge,
            { backgroundColor: badgeTone === "danger" ? theme.danger : theme.primary },
          ]}
        >
          <Text
            style={[
              styles.badgeText,
              { color: badgeTone === "danger" ? theme.dangerForeground : theme.primaryForeground },
            ]}
          >
            {count > 99 ? "99+" : count}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function TabsInner() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const attention = useAttentionCases({ state: "open", limit: 100 });
  const orders = useBarOrders("open");
  const attentionCount = attention.data?.items.length ?? 0;
  const barCount = orders.data?.items.length ?? 0;

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <FastHeader />
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: theme.primaryText,
          tabBarInactiveTintColor: theme.foregroundMuted,
          tabBarLabelStyle: styles.label,
          tabBarStyle: {
            backgroundColor: theme.surface,
            borderTopColor: theme.border,
            borderTopWidth: StyleSheet.hairlineWidth,
            height: 62 + insets.bottom,
            paddingBottom: Math.max(insets.bottom, 6),
            paddingTop: 6,
          },
          sceneStyle: { backgroundColor: theme.background },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: "Home",
            tabBarIcon: ({ focused }) => <TabIcon icon="liveFloor" focused={focused} />,
          }}
        />
        <Tabs.Screen
          name="bookings"
          options={{
            title: "Bookings",
            tabBarIcon: ({ focused }) => <TabIcon icon="bookings" focused={focused} />,
          }}
        />
        <Tabs.Screen
          name="attention"
          options={{
            title: "Attention",
            tabBarIcon: ({ focused }) => (
              <TabIcon icon="attention" focused={focused} count={attentionCount} badgeTone="danger" />
            ),
          }}
        />
        <Tabs.Screen
          name="bar"
          options={{
            title: "Bar",
            tabBarIcon: ({ focused }) => (
              <TabIcon icon="bar" focused={focused} count={barCount} badgeTone="primary" />
            ),
          }}
        />
      </Tabs>
    </View>
  );
}

export default function TabsLayout() {
  const { status, venueId } = useSession();
  if (status !== "authenticated" || !venueId) return null;
  return <TabsInner />;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  pill: {
    width: 48,
    height: 28,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  badge: {
    position: "absolute",
    right: -2,
    top: -4,
    minWidth: 18,
    height: 18,
    borderRadius: radius.full,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: {
    fontSize: 10,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  label: {
    fontSize: 11,
    fontWeight: "600",
  },
});

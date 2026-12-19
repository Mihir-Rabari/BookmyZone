import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppModal } from "@/components/ui/AppModal";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { Icon } from "@/design-system/icons";
import { radius, spacing, useTheme } from "@/design-system/theme";
import { useSession, useVenue } from "@/lib/auth/session";

/**
 * Slim top bar matching FastShell.tsx: B logo, venue name (switchable if multiple venues),
 * and sign out button.
 */
export function FastHeader() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const venue = useVenue();
  const { session, setVenueId, logout } = useSession();
  const [signingOut, setSigningOut] = useState(false);
  const [pickingVenue, setPickingVenue] = useState(false);

  const venues = session?.venues ?? [];
  const multiVenue = venues.length > 1;

  return (
    <>
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top,
            height: insets.top + 56,
            backgroundColor: theme.surface,
            borderBottomColor: theme.border,
          },
        ]}
      >
        <Pressable
          accessibilityRole={multiVenue ? "button" : "text"}
          disabled={!multiVenue}
          onPress={() => setPickingVenue(true)}
          style={styles.brand}
        >
          <BrandLogo size={32} />
          <Text style={[styles.venueName, { color: theme.foreground }]} numberOfLines={1}>
            VirtualPlaystation
          </Text>
          {multiVenue ? <Icon name="chevronDown" size={16} color={theme.foregroundMuted} /> : null}
        </Pressable>

        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Sign out"
            disabled={signingOut}
            onPress={() => {
              setSigningOut(true);
              void logout().catch(() => setSigningOut(false));
            }}
            style={({ pressed }) => [
              styles.iconBtn,
              { opacity: signingOut ? 0.45 : pressed ? 0.65 : 1 },
            ]}
          >
            <Icon name="logout" size={20} color={theme.foregroundMuted} />
          </Pressable>
        </View>
      </View>

      <AppModal
        visible={pickingVenue}
        onClose={() => setPickingVenue(false)}
        title="Switch venue"
        description="Choose which venue to manage."
      >
        <View style={styles.venueList}>
          {venues.map((v) => {
            const active = v.id === venue.id;
            return (
              <Pressable
                key={v.id}
                accessibilityRole="button"
                onPress={() => {
                  setVenueId(v.id);
                  setPickingVenue(false);
                }}
                style={[
                  styles.venueItem,
                  {
                    backgroundColor: active ? theme.primarySubtle : theme.surfaceMuted,
                    borderColor: active ? theme.primary : theme.border,
                  },
                ]}
              >
                <View style={styles.venueItemText}>
                  <Text style={[styles.venueItemName, { color: active ? theme.primaryText : theme.foreground }]}>
                    {v.name}
                  </Text>
                  <Text style={[styles.venueItemTz, { color: theme.foregroundSubtle }]}>{v.timezone}</Text>
                </View>
                {active ? <Icon name="check" size={18} color={theme.primaryText} /> : null}
              </Pressable>
            );
          })}
        </View>
      </AppModal>
    </>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  brand: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minWidth: 0,
    paddingRight: 8,
  },
  logo: {
    width: 32,
    height: 32,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  logoText: {
    fontSize: 16,
    fontWeight: "800",
  },
  venueName: {
    fontSize: 16,
    fontWeight: "700",
    flexShrink: 1,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  iconBtn: {
    width: 42,
    height: 42,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  venueList: {
    gap: 8,
  },
  venueItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 14,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  venueItemText: {
    gap: 2,
  },
  venueItemName: {
    fontSize: 15,
    fontWeight: "600",
  },
  venueItemTz: {
    fontSize: 12,
  },
});

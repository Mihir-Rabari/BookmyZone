import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppModal } from "@/components/ui/AppModal";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { Icon } from "@/design-system/icons";
import { radius, spacing, useTheme } from "@/design-system/theme";
import { useSession, useVenue } from "@/lib/auth/session";
import { nextAccountMenu, type AccountMenuEvent, type AccountMenuState } from "./account-menu";

/**
 * Slim top bar: B logo, switchable venue and an account menu for shared-device sign out.
 */
export function FastHeader() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const venue = useVenue();
  const { session, setVenueId, logout } = useSession();
  const { toast } = useToast();
  const [accountMenu, setAccountMenu] = useState<AccountMenuState>("closed");
  const accountMenuRef = useRef<AccountMenuState>("closed");
  const [pickingVenue, setPickingVenue] = useState(false);

  function moveAccountMenu(event: AccountMenuEvent) {
    const current = accountMenuRef.current;
    const next = nextAccountMenu(current, event);
    if (next === current) return false;
    accountMenuRef.current = next;
    setAccountMenu(next);
    return true;
  }

  async function confirmSignOut() {
    if (!moveAccountMenu("confirm")) return;
    try {
      // SessionProvider revokes server access and always clears local cookies/cache.
      await logout();
    } catch {
      toast({ title: "Sign-out request not confirmed", description: "Local sign-out was attempted. Reconnect to check before handing this device to another person.", tone: "warning" });
    } finally {
      moveAccountMenu("settled");
    }
  }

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
        <Button
          icon="user"
          variant="ghost"
          size="icon"
          accessibilityLabel="Account menu"
          disabled={accountMenu === "signing-out"}
          onPress={() => moveAccountMenu("open")}
        />
      </View>

      <AppModal
        visible={accountMenu !== "closed"}
        onClose={() => moveAccountMenu("close")}
        title={accountMenu === "menu" ? "Account" : "Sign out?"}
        description={accountMenu === "menu" ? "Manage your session on this device." : "Sign out of Book My Zone on this device. You will need to sign in again to manage bookings."}
      >
        {accountMenu === "menu" ? (
          <Button icon="logout" variant="secondary" fullWidth label="Sign out" onPress={() => moveAccountMenu("ask")} />
        ) : (
          <View style={styles.accountActions}>
            <Button variant="secondary" fullWidth label="Cancel" disabled={accountMenu === "signing-out"} onPress={() => moveAccountMenu("close")} />
            <Button icon="logout" variant="destructive" fullWidth label="Sign out" loading={accountMenu === "signing-out"} onPress={() => void confirmSignOut()} />
          </View>
        )}
      </AppModal>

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
  accountActions: {
    gap: 8,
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

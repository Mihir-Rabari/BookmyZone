import { QueryClientProvider, focusManager } from "@tanstack/react-query";
import { Stack, useRouter, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState, type ReactNode } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { Button } from "@/components/ui/Button";
import { ForbiddenState, LoadingState } from "@/components/ui/States";
import { ToastProvider } from "@/components/ui/Toast";
import { radius, spacing, useTheme } from "@/design-system/theme";
import { StepUpModal } from "@/features/auth/StepUpModal";
import { cookieJar } from "@/lib/api/cookie-jar";
import { ANONYMOUS, SessionProvider, useSession } from "@/lib/auth/session";
import { getServerConfig } from "@/lib/config/server";
import {
  startFloorMonitor,
  stopFloorMonitor,
  updateFloorMonitorCookie,
} from "@/lib/notifications/floor-monitor";
import { createQueryClient, markSessionAnonymous } from "@/lib/query/client";

export const unstable_settings = {
  anchor: "(tabs)",
};

const AUTH_ROUTES = new Set(["login", "mfa", "mfa-setup", "change-password"]);

function AuthGate({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const { status, mfaRequired, mfaEnrollment, session, venueId, noVenueAccess, can, error, refetch, logout } = useSession();
  const segments = useSegments();
  const router = useRouter();

  const rootSegment = segments[0] ?? "";
  const inAuthRoute = AUTH_ROUTES.has(rootSegment);
  const mustChangePassword = session?.mustChangePassword === true;
  const canManageOps = can("operations.manage");
  const activeVenue = session?.venues.find((v) => v.id === venueId) ?? null;
  const activeVenueId = activeVenue?.id ?? null;
  const activeVenueName = activeVenue?.name ?? "";
  const activeVenueTimezone = activeVenue?.timezone ?? "";

  useEffect(() => {
    if (status === "loading" || error) return;

    if (status === "anonymous") {
      stopFloorMonitor();
      return;
    }

    if (mustChangePassword || noVenueAccess || !canManageOps || !activeVenueId) {
      stopFloorMonitor();
      return;
    }

    const startWithCookie = (cookieHeader: string) => {
      void startFloorMonitor({
        apiBaseUrl: getServerConfig().apiBaseUrl,
        venueId: activeVenueId,
        venueName: activeVenueName,
        timezone: activeVenueTimezone,
        cookieHeader,
      });
    };

    const initialCookie = cookieJar.getCookieHeader();
    let started = Boolean(initialCookie);
    if (initialCookie) {
      startWithCookie(initialCookie);
    }

    return cookieJar.subscribe((nextCookie) => {
      if (!nextCookie) {
        started = false;
        stopFloorMonitor();
      } else if (!started) {
        started = true;
        startWithCookie(nextCookie);
      } else {
        updateFloorMonitorCookie(nextCookie);
      }
    });
  }, [status, error, mustChangePassword, noVenueAccess, canManageOps, activeVenueId, activeVenueName, activeVenueTimezone]);

  useEffect(() => {
    if (status === "loading" || error) return;

    if (status === "anonymous") {
      if (mfaEnrollment && rootSegment !== "mfa-setup") {
        router.replace("/mfa-setup");
      } else if (mfaRequired && !mfaEnrollment && rootSegment !== "mfa") {
        router.replace("/mfa");
      } else if (!mfaRequired && !mfaEnrollment && rootSegment !== "login") {
        router.replace("/login");
      }
      return;
    }

    if (status === "authenticated" && mustChangePassword) {
      if (rootSegment !== "change-password") {
        router.replace("/change-password");
      }
      return;
    }

    if (status === "authenticated" && inAuthRoute) {
      router.replace("/(tabs)");
    }
  }, [status, mfaRequired, mfaEnrollment, mustChangePassword, inAuthRoute, rootSegment, error, router]);

  if (status === "loading") {
    return (
      <View style={[styles.splash, { backgroundColor: theme.background }]}>
        <BrandLogo size={60} />
        <Text style={[styles.splashTitle, { color: theme.foreground }]}>Book My Zone</Text>
        <LoadingState label="Checking your session" />
      </View>
    );
  }

  if (error && !inAuthRoute) {
    return (
      <View style={[styles.splash, { backgroundColor: theme.background }]}>
        <BrandLogo size={60} />
        <Text style={[styles.splashTitle, { color: theme.foreground }]}>Cannot reach backend</Text>
        <Text style={[styles.splashSubtitle, { color: theme.foregroundMuted }]}>{error.message}</Text>
        <View style={styles.errorActions}>
          <Button icon="refresh" label="Retry" onPress={refetch} />
        </View>
      </View>
    );
  }

  if (status === "authenticated" && !mustChangePassword && !inAuthRoute) {
    if (noVenueAccess) {
      return (
        <View style={[styles.splash, { backgroundColor: theme.background }]}>
          <ForbiddenState
            title="No venue access"
            description="No active venue is assigned to this admin account."
            onSignOut={() => void logout()}
          />
        </View>
      );
    }
    if (!can("operations.manage")) {
      return (
        <View style={[styles.splash, { backgroundColor: theme.background }]}>
          <ForbiddenState onSignOut={() => void logout()} />
        </View>
      );
    }
  }

  return <>{children}</>;
}

export default function RootLayout() {
  const theme = useTheme();
  const [qc] = useState(() => {
    let clientRef: ReturnType<typeof createQueryClient> | null = null;
    const c = createQueryClient(() => {
      void cookieJar.clear();
      if (clientRef) {
        clientRef.removeQueries({ queryKey: ["bar"] });
        markSessionAnonymous(clientRef, ANONYMOUS);
      }
    });
    clientRef = c;
    return c;
  });

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      focusManager.setFocused(state === "active");
    });
    return () => sub.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <ToastProvider>
        <QueryClientProvider client={qc}>
          <SessionProvider>
            <StatusBar style={theme.isDark ? "light" : "dark"} />
            <AuthGate>
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.background } }}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="new" options={{ presentation: "card" }} />
                <Stack.Screen name="bookings/[id]" options={{ presentation: "card" }} />
                <Stack.Screen name="login" />
                <Stack.Screen name="mfa" />
                <Stack.Screen name="mfa-setup" />
                <Stack.Screen name="change-password" />
              </Stack>
            </AuthGate>
            <StepUpModal />
          </SessionProvider>
        </QueryClientProvider>
      </ToastProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.xl,
    gap: spacing.lg,
  },
  splashLogo: {
    width: 56,
    height: 56,
    borderRadius: radius.xl,
    alignItems: "center",
    justifyContent: "center",
  },
  splashLogoText: {
    fontSize: 28,
    fontWeight: "800",
  },
  splashTitle: {
    fontSize: 22,
    fontWeight: "700",
  },
  splashSubtitle: {
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
  },
  errorActions: {
    flexDirection: "row",
    gap: 10,
    flexWrap: "wrap",
    justifyContent: "center",
  },
});

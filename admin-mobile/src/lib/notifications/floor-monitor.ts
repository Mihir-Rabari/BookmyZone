import { NativeModules, PermissionsAndroid, Platform } from "react-native";

interface FloorMonitorNativeModule {
  start(
    apiBaseUrl: string,
    venueId: string,
    venueName: string,
    timezone: string,
    cookieHeader: string,
  ): void;
  updateCookie(cookieHeader: string): void;
  stop(): void;
}

const nativeFloorMonitor: FloorMonitorNativeModule | undefined =
  Platform.OS === "android" ? (NativeModules.FloorMonitor as FloorMonitorNativeModule | undefined) : undefined;

let permissionRequestedThisSession = false;

async function ensureNotificationPermission(): Promise<void> {
  if (Platform.OS !== "android" || typeof Platform.Version !== "number" || Platform.Version < 33) {
    return;
  }
  if (permissionRequestedThisSession) return;
  permissionRequestedThisSession = true;
  try {
    const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    const already = await PermissionsAndroid.check(perm);
    if (!already) {
      await PermissionsAndroid.request(perm);
    }
  } catch {
    // Ignore permission prompt failures; the service still respects runtime permission checks.
  }
}

export interface StartFloorMonitorOptions {
  apiBaseUrl: string;
  venueId: string;
  venueName: string;
  timezone: string;
  cookieHeader: string;
}

/**
 * Starts (or refreshes) the Android background FloorMonitorService so new
 * bookings and session end alerts fire even when the app is closed.
 */
export async function startFloorMonitor(opts: StartFloorMonitorOptions): Promise<void> {
  if (!nativeFloorMonitor) return;
  if (!opts.apiBaseUrl || !opts.venueId || !opts.cookieHeader) return;
  await ensureNotificationPermission();
  nativeFloorMonitor.start(
    opts.apiBaseUrl,
    opts.venueId,
    opts.venueName,
    opts.timezone,
    opts.cookieHeader,
  );
}

/** Updates the stored session cookie without resetting the notification baseline. */
export function updateFloorMonitorCookie(cookieHeader: string): void {
  if (!nativeFloorMonitor || !cookieHeader) return;
  nativeFloorMonitor.updateCookie(cookieHeader);
}

/** Clears persisted monitoring state and stops the Android foreground service. */
export function stopFloorMonitor(): void {
  if (!nativeFloorMonitor) return;
  nativeFloorMonitor.stop();
}

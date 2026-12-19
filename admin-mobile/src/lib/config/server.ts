import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

export interface ServerConfig {
  apiBaseUrl: string;
  appOrigin: string;
}

const STORAGE_KEY = "bmz_server_config";

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function defaultApiBaseUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
  if (fromEnv) return normalizeBaseUrl(fromEnv);
  return "https://api-virtualplaystation.bookmyzone.in";
}

export function deriveDefaultAppOrigin(apiBaseUrl: string): string {
  const fromEnv = process.env.EXPO_PUBLIC_APP_ORIGIN?.trim();
  if (fromEnv) return normalizeBaseUrl(fromEnv);
  try {
    const u = new URL(apiBaseUrl);
    if (
      u.port === "3001" &&
      (u.hostname === "localhost" ||
        u.hostname === "127.0.0.1" ||
        u.hostname === "10.0.2.2" ||
        /^192\.168\./.test(u.hostname) ||
        /^10\./.test(u.hostname) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(u.hostname))
    ) {
      return "http://localhost:3000";
    }
    if (/^api-/i.test(u.host)) {
      return `${u.protocol}//${u.host.replace(/^api-/i, "admin-")}`;
    }
    return u.origin;
  } catch {
    return "http://localhost:3000";
  }
}

export function getDefaultServerConfig(): ServerConfig {
  const apiBaseUrl = defaultApiBaseUrl();
  return {
    apiBaseUrl,
    appOrigin: deriveDefaultAppOrigin(apiBaseUrl),
  };
}

let currentConfig: ServerConfig = getDefaultServerConfig();
let loaded = false;
const listeners = new Set<(cfg: ServerConfig) => void>();

export function getServerConfig(): ServerConfig {
  return currentConfig;
}

export function subscribeServerConfig(fn: (cfg: ServerConfig) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function notifyListeners() {
  for (const fn of listeners) fn(currentConfig);
}

async function readRaw(): Promise<string | null> {
  try {
    if (Platform.OS === "web") {
      return typeof globalThis.localStorage !== "undefined"
        ? globalThis.localStorage.getItem(STORAGE_KEY)
        : null;
    }
    return await SecureStore.getItemAsync(STORAGE_KEY);
  } catch {
    return null;
  }
}

async function writeRaw(value: string | null): Promise<void> {
  try {
    if (Platform.OS === "web") {
      if (typeof globalThis.localStorage !== "undefined") {
        if (value === null) globalThis.localStorage.removeItem(STORAGE_KEY);
        else globalThis.localStorage.setItem(STORAGE_KEY, value);
      }
      return;
    }
    if (value === null) await SecureStore.deleteItemAsync(STORAGE_KEY);
    else await SecureStore.setItemAsync(STORAGE_KEY, value);
  } catch {
    // Graceful fallback if secure storage is unavailable in test/dev runtimes.
  }
}

export function useServerConfig(): ServerConfig {
  return useSyncExternalStore(subscribeServerConfig, getServerConfig, getServerConfig);
}

export async function loadServerConfig(): Promise<ServerConfig> {
  if (loaded) return currentConfig;
  currentConfig = getDefaultServerConfig();
  await writeRaw(null);
  loaded = true;
  return currentConfig;
}

export async function saveServerConfig(next: { apiBaseUrl: string; appOrigin?: string }): Promise<ServerConfig> {
  const apiBaseUrl = normalizeBaseUrl(next.apiBaseUrl);
  const appOrigin =
    next.appOrigin && next.appOrigin.trim()
      ? normalizeBaseUrl(next.appOrigin)
      : deriveDefaultAppOrigin(apiBaseUrl);
  currentConfig = { apiBaseUrl, appOrigin };
  loaded = true;
  await writeRaw(
    JSON.stringify({
      ...currentConfig,
      envDefault: getDefaultServerConfig().apiBaseUrl,
      envDefaultOrigin: getDefaultServerConfig().appOrigin,
    }),
  );
  notifyListeners();
  return currentConfig;
}

export async function resetServerConfig(): Promise<ServerConfig> {
  currentConfig = getDefaultServerConfig();
  loaded = true;
  await writeRaw(null);
  notifyListeners();
  return currentConfig;
}

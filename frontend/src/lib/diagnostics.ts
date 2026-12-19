/**
 * Small on-device log of failed requests and forced sign-outs, kept in localStorage (key `bmz-diag`, newest last, at most 80 entries).
 * It exists to explain "I was signed out" reports. It records only the time, method, path (ids included, query string removed),
 * status, error code and the server's message; never request or response bodies, passwords, codes or cookies.
 * Read it in the browser console with `bmzDiag()` and clear it with `bmzDiag.clear()`.
 */
const KEY = "bmz-diag";
const MAX = 80;

export interface DiagEntry {
  at: string;
  kind: "http" | "network" | "signed-out";
  method?: string;
  path?: string;
  status?: number;
  code?: string;
  message?: string;
  page?: string;
}

function read(): DiagEntry[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as DiagEntry[]) : [];
  } catch {
    return [];
  }
}

export function recordDiag(entry: Omit<DiagEntry, "at" | "page">): void {
  if (typeof window === "undefined") return;
  try {
    const next = [...read(), { at: new Date().toISOString(), page: window.location.pathname, ...entry }].slice(-MAX);
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: diagnostics must never break the app */
  }
}

export const pathOnly = (url: string): string => url.split("?")[0] ?? url;

export function installDiagHelper(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as { bmzDiag?: (() => DiagEntry[]) & { clear?: () => void } };
  if (w.bmzDiag) return;
  const fn = (() => {
    const rows = read();
    console.table(rows);
    return rows;
  }) as (() => DiagEntry[]) & { clear?: () => void };
  fn.clear = () => window.localStorage.removeItem(KEY);
  w.bmzDiag = fn;
}

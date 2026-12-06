import { useSyncExternalStore } from "react";

/** In-memory replacement for next/navigation: search params live in a tiny store so URL-state hooks re-render. */
let search = "";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const pushed: string[] = [];
export const nav = {
  set(qs: string) {
    search = qs.replace(/^\?/, "");
    emit();
  },
  get: () => search,
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const navigationMock = {
  useSearchParams: () => {
    const s = useSyncExternalStore(subscribe, () => search, () => search);
    return new URLSearchParams(s);
  },
  usePathname: () => "/test",
  useRouter: () => ({
    replace: (url: string) => nav.set(url.includes("?") ? url.slice(url.indexOf("?") + 1) : ""),
    push: (url: string) => { pushed.push(url); nav.set(url.includes("?") ? url.slice(url.indexOf("?") + 1) : ""); },
    back: () => {},
    refresh: () => {},
    prefetch: () => {},
  }),
};

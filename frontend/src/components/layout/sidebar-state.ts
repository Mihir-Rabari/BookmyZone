import { useCallback, useSyncExternalStore } from "react";

/** localStorage key holding the desktop sidebar state: "1" = collapsed to the icon rail. */
export const SIDEBAR_KEY = "bmz.sidebar.collapsed";

export const parseCollapsed = (raw: string | null): boolean => raw === "1";
export const serializeCollapsed = (collapsed: boolean): string => (collapsed ? "1" : "0");

const listeners = new Set<() => void>();
const read = () => {
  try {
    return parseCollapsed(window.localStorage.getItem(SIDEBAR_KEY));
  } catch {
    return false;
  }
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
};

/** Desktop sidebar collapsed flag, remembered in localStorage (server render and first paint: expanded). */
export function useSidebarCollapsed(): [boolean, (next: boolean) => void] {
  const collapsed = useSyncExternalStore(subscribe, read, () => false);
  const set = useCallback((next: boolean) => {
    try {
      window.localStorage.setItem(SIDEBAR_KEY, serializeCollapsed(next));
    } catch {
      /* storage unavailable: the choice lasts until reload */
    }
    listeners.forEach((l) => l());
  }, []);
  return [collapsed, set];
}

"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef } from "react";

/**
 * Filter/search state in the URL (shareable, preserved on back navigation).
 * `defaults` lists allowed keys; empty or default values are dropped from the URL.
 */
export function useUrlState<T extends Record<string, string>>(defaults: T) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  // `defaults` is usually an inline literal (new identity each render), so it is compared by value.
  const defaultsKey = JSON.stringify(defaults);
  const query = params.toString();
  const state = useMemo(() => {
    const base = JSON.parse(defaultsKey) as Record<string, string>;
    const out: Record<string, string> = { ...base };
    const current = new URLSearchParams(query);
    for (const key of Object.keys(base)) {
      const v = current.get(key);
      if (v !== null) out[key] = v;
    }
    return out as T;
  }, [defaultsKey, query]);

  // The setter reads the latest query and defaults from refs, so its identity is stable. Callers memoize table columns around it,
  // and a setter that closed over old params would silently drop filters changed since the columns were built.
  const latest = useRef({ query, defaultsKey });
  useEffect(() => {
    latest.current = { query, defaultsKey };
  });
  const set = useCallback(
    (patch: Partial<T>) => {
      const base = JSON.parse(latest.current.defaultsKey) as Record<string, string>;
      const next = new URLSearchParams(latest.current.query);
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || v === "" || v === base[k]) next.delete(k);
        else next.set(k, String(v));
      }
      const qs = next.toString();
      latest.current = { ...latest.current, query: qs };
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  const reset = useCallback(() => {
    latest.current = { ...latest.current, query: "" };
    router.replace(pathname, { scroll: false });
  }, [pathname, router]);
  return [state, set, reset] as const;
}

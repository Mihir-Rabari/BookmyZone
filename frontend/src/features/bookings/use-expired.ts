"use client";

import { useEffect, useState } from "react";

/** True once the given instant has passed. Re-evaluates when the instant changes. */
export function useExpired(expiresAt: string | undefined): boolean {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!expiresAt) return;
    const ms = new Date(expiresAt).getTime() - Date.now();
    if (ms <= 0) {
      const t = setTimeout(() => setExpired(true), 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setExpired(true), ms);
    return () => {
      clearTimeout(t);
      setExpired(false);
    };
  }, [expiresAt]);
  return Boolean(expiresAt) && expired;
}

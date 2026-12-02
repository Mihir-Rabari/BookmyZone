"use client";

import { useCallback, useState } from "react";

/** Cursor pagination state for server lists: a stack of cursors so "Previous" works. */
export function useCursorPages() {
  const [stack, setStack] = useState<string[]>([]);
  const reset = useCallback(() => setStack([]), []);
  return {
    cursor: stack.length ? stack[stack.length - 1] : undefined,
    reset,
    /** Props for DataTable `pagination`, given the `nextCursor` of the loaded page. */
    pagination: (nextCursor: string | null | undefined) => ({
      hasNext: Boolean(nextCursor),
      hasPrevious: stack.length > 0,
      onNext: () => {
        if (nextCursor) setStack((s) => [...s, nextCursor]);
      },
      onPrevious: () => setStack((s) => s.slice(0, -1)),
    }),
  };
}

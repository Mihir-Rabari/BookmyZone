import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { parseCollapsed, serializeCollapsed, SIDEBAR_KEY, useSidebarCollapsed } from "./sidebar-state";

describe("sidebar state", () => {
  beforeEach(() => window.localStorage.clear());

  it("round-trips the flag", () => {
    expect(parseCollapsed(serializeCollapsed(true))).toBe(true);
    expect(parseCollapsed(serializeCollapsed(false))).toBe(false);
    expect(parseCollapsed(null)).toBe(false);
  });

  it("remembers the choice in localStorage", () => {
    const { result } = renderHook(() => useSidebarCollapsed());
    expect(result.current[0]).toBe(false);
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBe("1");
    const second = renderHook(() => useSidebarCollapsed());
    expect(second.result.current[0]).toBe(true);
  });
});

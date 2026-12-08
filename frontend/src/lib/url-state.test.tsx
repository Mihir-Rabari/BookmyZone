import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let search = "kind=a";
const replace = vi.fn((url: string) => {
  search = url.includes("?") ? url.split("?")[1]! : "";
});
const router = { replace };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/invoices",
  useSearchParams: () => new URLSearchParams(search),
}));

import { useUrlState } from "./url-state";

describe("useUrlState", () => {
  beforeEach(() => {
    search = "kind=a";
    replace.mockClear();
  });

  it("keeps a stable setter that applies a patch to the latest URL, not to the URL of the render that created it", () => {
    const { result, rerender } = renderHook(() => useUrlState({ kind: "all", number: "", detail: "" }));
    const firstSetter = result.current[1];
    act(() => result.current[1]({ number: "INV-1" }));
    rerender();
    expect(result.current[1]).toBe(firstSetter);
    // A column cell built on the first render opens a detail: the number filter set in between must survive.
    act(() => firstSetter({ detail: "x" }));
    expect(replace).toHaveBeenLastCalledWith("/invoices?kind=a&number=INV-1&detail=x", { scroll: false });
  });

  it("applies a patch made in the same tick as reset to the cleared query, not to the pre-reset one", () => {
    const { result } = renderHook(() => useUrlState({ kind: "all", number: "" }));
    act(() => {
      result.current[2]();
      result.current[1]({ number: "INV-2" });
    });
    expect(replace).toHaveBeenLastCalledWith("/invoices?number=INV-2", { scroll: false });
  });
});

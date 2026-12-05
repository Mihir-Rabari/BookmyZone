import { QueryObserver } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { createQueryClient, markSessionAnonymous } from "./client";
import { queryKeys } from "./keys";

describe("markSessionAnonymous", () => {
  it("notifies mounted session observers and drops other cached data", async () => {
    const client = createQueryClient();
    client.setQueryData(queryKeys.session, { kind: "authenticated" });
    client.setQueryData(["venue", "v-1", "bookings"], [1]);
    const seen: unknown[] = [];
    const obs = new QueryObserver(client, { queryKey: queryKeys.session, queryFn: async () => ({ kind: "authenticated" }), staleTime: Infinity });
    const off = obs.subscribe((r) => seen.push(r.data));
    markSessionAnonymous(client, { kind: "anonymous" });
    expect(seen.at(-1)).toEqual({ kind: "anonymous" });
    expect(client.getQueryData(["venue", "v-1", "bookings"])).toBeUndefined();
    off();
  });
});

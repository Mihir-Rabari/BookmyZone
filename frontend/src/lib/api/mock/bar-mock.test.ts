import { describe, expect, it } from "vitest";
import { createBarApi } from "../bar";
import { createMockBarTransport } from "./bar-mock";

describe("mock bar settlement", () => {
  it("records partial and full payments, rejects overpayment and preserves booking isolation", async () => {
    const api = createBarApi("v-1", createMockBarTransport());
    expect((await api.tab("bk-1")).due.amountMinor).toBe("13000");
    const partial = await api.settle("bk-1", { method: "cash", amountMinor: "3000" });
    expect(partial.paid.amountMinor).toBe("3000");
    expect(partial.due.amountMinor).toBe("10000");
    await expect(api.settle("bk-1", { method: "cash", amountMinor: "10001" })).rejects.toThrow(/what is due/);
    const settled = await api.settle("bk-1", { method: "upi", utr: "utr123456" });
    expect(settled.paid.amountMinor).toBe("13000");
    expect(settled.due.amountMinor).toBe("0");
    expect(settled.payments.map(({ method, amount, utr }) => ({ method, amount, utr }))).toEqual([
      { method: "cash", amount: { amountMinor: "3000", currency: "INR" }, utr: null },
      { method: "upi", amount: { amountMinor: "10000", currency: "INR" }, utr: "UTR123456" },
    ]);
    expect((await api.tab("bk-1")).payments).toHaveLength(2);
    expect((await api.tab("bk-2")).paid.amountMinor).toBe("0");
    await expect(api.settle("bk-1", { method: "cash" })).rejects.toThrow(/what is due/);
  });
});

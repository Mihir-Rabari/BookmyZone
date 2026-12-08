import { describe, expect, it } from "vitest";
import { createBarApi } from "../bar";
import { createMockTransport } from "./index";

// The bar is called in the backend's own shape, so the mock must answer those exact routes (a missing route was a console 404 on every booking detail).
const bar = () => createBarApi("v-1", createMockTransport({ authenticated: true }));

describe("mock bar routes mirror the backend", () => {
  it("answers the booking tab route with an empty tab", async () => {
    const tab = await bar().tab("bk-1");
    expect(tab).toMatchObject({ bookingId: "bk-1", ordered: { amountMinor: "0" }, due: { amountMinor: "0" }, orders: [], payments: [] });
  });

  it("takes stock on order, returns it on cancel, and settles the tab in parts", async () => {
    const api = bar();
    const [coffee] = (await api.items("active")).items.filter((i) => i.name === "Cold coffee");
    const order = await api.createOrder({ bookingId: "bk-1", lines: [{ itemId: coffee.id, qty: 2 }] });
    expect(order.total.amountMinor).toBe("24000");
    expect((await api.items()).items.find((i) => i.id === coffee.id)!.stockQty).toBe(coffee.stockQty - 2);
    expect((await api.orders("open")).openCount).toBe(1);
    expect((await api.tab("bk-1")).due.amountMinor).toBe("24000");

    const partial = await api.settle("bk-1", { method: "cash", amountMinor: "10000" });
    expect(partial.due.amountMinor).toBe("14000");
    await expect(api.settle("bk-1", { method: "cash", amountMinor: "99999" })).rejects.toMatchObject({ status: 400 });

    await api.cancel(order.id, order.version);
    expect((await api.items()).items.find((i) => i.id === coffee.id)!.stockQty).toBe(coffee.stockQty);
    expect((await api.tab("bk-1")).ordered.amountMinor).toBe("0");
  });

  it("refuses out-of-stock items and unknown bookings like the backend", async () => {
    const api = bar();
    const nachos = (await api.items()).items.find((i) => i.stockQty === 0)!;
    await expect(api.createOrder({ bookingId: "bk-1", lines: [{ itemId: nachos.id, qty: 1 }] })).rejects.toMatchObject({ status: 400 });
    await expect(api.tab("nope")).rejects.toMatchObject({ status: 404 });
  });
});

import { expect, test, type Page } from "@playwright/test";
import { login, pickCustomer, watch } from "./helpers";

async function pick(page: Page, combobox: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: combobox }).click();
  await page.getByRole("option", { name: option }).click();
}

/** Names of the stations offered by the station dropdown. */
async function stationOptions(page: Page): Promise<string[]> {
  await page.getByRole("combobox", { name: /^Station/ }).click();
  await expect(page.getByRole("option").first()).toBeVisible();
  const names = await page.getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  return names;
}

test.describe("fast daily operations (mock API)", () => {
  test("a walk-in is booked in two steps and the booked station leaves the dropdown", async ({ page }) => {
    const d = watch(page);
    await login(page, "/bookings/new");
    await pickCustomer(page, "Asha Kulkarni");
    const before = await stationOptions(page);
    expect(before.some((n) => n.startsWith("PC 3"))).toBe(true);
    // The seeded live session keeps Console 1 busy and Console 3 is offline.
    expect(before.some((n) => n.startsWith("Console 1"))).toBe(false);
    expect(before.some((n) => n.startsWith("Console 3"))).toBe(false);
    await pick(page, /^Station/, /^PC 3/);
    await pick(page, "Game", "Tactical Squad");
    await expect(page.getByRole("group", { name: "Itemized quote" })).toContainText("Total");
    await page.getByRole("button", { name: "Book", exact: true }).click();
    // Creating a booking opens its detail page.
    await expect(page.getByRole("heading", { level: 1, name: "Booking for Asha Kulkarni" })).toBeVisible();
    await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();

    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Bookings" }).click();
    await page.getByRole("link", { name: "New booking" }).click();
    await pickCustomer(page, "Rohan Mehta");
    const after = await stationOptions(page);
    expect(after.some((n) => n.startsWith("PC 3"))).toBe(false);
    expect(d.consoleErrors).toEqual([]);
  });

  test("a wheel is listed as an entry on its station and preselects the accessory", async ({ page }) => {
    await login(page, "/bookings/new");
    await pickCustomer(page, "Asha Kulkarni");
    await pick(page, /^Station/, "Racing wheel on Console 2");
    await expect(page.getByRole("combobox", { name: /^Accessory/ })).toContainText("Racing wheel");
  });

  test("UPI confirmation takes a valid UTR (or none), then the booking is confirmed and leaves Attention Needed", async ({ page }) => {
    const d = watch(page);
    await login(page, "/bookings/new");
    await pickCustomer(page, "Priya Nair");
    await pick(page, /^Station/, /^PC 3/);
    await pick(page, "Game", "Tactical Squad");
    await expect(page.getByRole("group", { name: "Itemized quote" })).toContainText("Total");
    await pick(page, "Payment method", "UPI");
    await page.getByRole("button", { name: "Book", exact: true }).click();
    await expect(page.getByText("Awaiting payment confirmation")).toBeVisible();

    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Attention/ }).click();
    const card = page.getByRole("listitem").filter({ hasText: "Payment to confirm: Priya Nair" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Confirm payment" }).click();
    const dialog = page.getByRole("dialog", { name: "Confirm payment" });
    // The UTR is optional for staff, but a malformed one is refused (6 to 30 letters or digits).
    await dialog.getByLabel(/UTR number/).fill("12 34");
    await dialog.getByRole("button", { name: "Confirm payment" }).click();
    await expect(dialog.getByText(/Enter the UTR/)).toBeVisible();
    await dialog.getByLabel(/UTR number/).fill("UTR20240001");
    await dialog.getByLabel(/Note/).fill("Paid on phone");
    await dialog.getByRole("button", { name: "Confirm payment" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Payment to confirm: Priya Nair" })).toHaveCount(0);

    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Bookings" }).click();
    await page.getByRole("button", { name: "Confirmed", exact: true }).click();
    await expect(page.getByRole("table", { name: "Bookings" })).toContainText("UTR UTR20240001");
    expect(d.consoleErrors).toEqual([]);
  });

  test("issue #4: completing a session frees the station on the live floor and in the booking dropdown", async ({ page }) => {
    await login(page, "/live-floor");
    const card = page.getByRole("group", { name: "Console 1" });
    await expect(card).toContainText("In session");
    await card.getByRole("button", { name: "Complete session" }).click();
    await page.getByRole("dialog", { name: "Complete session" }).getByRole("button", { name: "Complete session" }).click();
    await expect(card).toContainText("Free now");
    await card.getByRole("link", { name: "Book a session" }).click();
    await pickCustomer(page, "Asha Kulkarni");
    expect((await stationOptions(page)).some((n) => n.startsWith("Console 1"))).toBe(true);
  });
});

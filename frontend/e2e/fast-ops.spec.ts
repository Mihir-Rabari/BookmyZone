import { expect, test, type Page } from "@playwright/test";
import { login, pickCustomer, pickBookingChoice, selectAdvanceStart, settleBarBeforeCompletion, watch } from "./helpers";

async function pick(page: Page, combobox: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: combobox }).click();
  await page.getByRole("option", { name: option }).click();
}

/** Names of the station choices available for the full requested window. */
async function stationOptions(page: Page): Promise<string[]> {
  const group = page.getByRole("radiogroup", { name: "Station" });
  await expect(group.getByRole("radio").first()).toBeVisible();
  return group.getByRole("radio").allTextContents();
}

test.describe("fast daily operations (mock API)", () => {
  test("a walk-in starts in two steps and the booked station leaves the choices", async ({ page }) => {
    const d = watch(page);
    await login(page, "/bookings/new");
    await pickCustomer(page, "Asha Kulkarni");
    const before = await stationOptions(page);
    expect(before.some((n) => n.startsWith("PC 3"))).toBe(true);
    // The seeded live session keeps Console 1 busy and Console 3 is offline.
    expect(before.some((n) => n.startsWith("Console 1"))).toBe(false);
    expect(before.some((n) => n.startsWith("Console 3"))).toBe(false);
    await pickBookingChoice(page, "Station", /^PC 3/);
    await pickBookingChoice(page, "Game", "Tactical Squad");
    await expect(page.getByRole("group", { name: "Itemized quote" })).toContainText("Total");
    await page.getByRole("button", { name: "Start session", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Booking for Asha Kulkarni" })).toBeVisible();
    await expect(page.getByTestId("booking-live-clock")).toBeVisible();

    await page.getByRole("link", { name: "All bookings" }).click();
    await page.getByRole("link", { name: "New booking" }).click();
    await pickCustomer(page, "Rohan Mehta");
    const after = await stationOptions(page);
    expect(after.some((n) => n.startsWith("PC 3"))).toBe(false);
    expect(d.consoleErrors).toEqual([]);
  });

  test("a wheel is listed as an entry on its station and preselects the accessory", async ({ page }) => {
    await login(page, "/bookings/new");
    await pickCustomer(page, "Asha Kulkarni");
    await pickBookingChoice(page, "Station", "Racing wheel on Console 2");
    await expect(page.getByRole("combobox", { name: /^Accessory/ })).toContainText("Racing wheel");
  });

  test("advance UPI confirmation validates a supplied UTR, then the booking leaves Attention Needed", async ({ page }) => {
    const d = watch(page);
    await login(page, "/bookings/new");
    await pickCustomer(page, "Priya Nair");
    await selectAdvanceStart(page);
    await pickBookingChoice(page, "Station", /^PC 3/);
    await pickBookingChoice(page, "Game", "Tactical Squad");
    await expect(page.getByRole("group", { name: "Itemized quote" })).toContainText("Total");
    await pickBookingChoice(page, "Payment method", "UPI");
    await page.getByRole("button", { name: "Book", exact: true }).click();
    await expect(page.getByText("Awaiting payment confirmation")).toBeVisible();

    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /Attention/ }).click();
    const card = page.getByRole("listitem").filter({ hasText: "Payment to confirm: Priya Nair" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Confirm payment" }).click();
    const dialog = page.getByRole("dialog", { name: "Confirm payment" });
    await expect(dialog.getByLabel(/UTR number/)).toBeVisible();
    await dialog.getByLabel(/UTR number/).fill("ab-1");
    await dialog.getByRole("button", { name: "Confirm payment" }).click();
    await expect(dialog.getByText(/Enter the UTR/)).toBeVisible();
    await dialog.getByLabel(/UTR number/).fill("UTR20240001");
    await dialog.getByLabel(/Note/).fill("Paid on phone");
    await dialog.getByRole("button", { name: "Confirm payment" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Payment to confirm: Priya Nair" })).toHaveCount(0);

    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Bookings" }).click();
    await pick(page, "Status", "Confirmed");
    await expect(page.getByRole("table", { name: "Bookings" })).toContainText("UTR UTR20240001");
    expect(d.consoleErrors).toEqual([]);
  });

  test("issue #4: completing a session frees the station on the live floor and in the booking choices", async ({ page }) => {
    await login(page, "/live-floor");
    const card = page.getByRole("group", { name: "Console 1" });
    await expect(card).toContainText("In session");
    await card.getByRole("button", { name: "Complete session" }).click();
    await settleBarBeforeCompletion(page);
    await expect(card).toContainText("Free now");
    await card.getByRole("link", { name: "Book a session" }).click();
    await pickCustomer(page, "Asha Kulkarni");
    expect((await stationOptions(page)).some((n) => n.startsWith("Console 1"))).toBe(true);
  });
});

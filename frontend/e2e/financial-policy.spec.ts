import { expect, test, type Page } from "@playwright/test";
import { login, watch } from "./helpers";

async function pick(page: Page, label: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}
const nextBtn = (page: Page) => page.getByRole("button", { name: "Next", exact: true });

test.describe("financial policy forms (U-2, U-8, U-9, U-11)", () => {
  test("cancellation fee defaults to zero on the captured amount with a configurable deadline", async ({ page }) => {
    const d = watch(page);
    await login(page, "/settings");
    await expect(page.getByLabel("Fee percentage")).toHaveValue("0");
    await expect(page.getByLabel(/Cancellation deadline/)).toHaveValue("0");
    await expect(page.getByText("The default fee is zero")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Fee basis" })).toBeDisabled();
    await page.getByLabel(/Cancellation deadline/).fill("abc");
    await expect(page.getByText(/Enter whole minutes from 0 to 43200/)).toBeVisible();
    expect(d.consoleErrors).toEqual([]);
  });

  test("refund override needs a longer reason and states MFA step-up and audit", async ({ page }) => {
    const d = watch(page);
    await login(page, "/payments");
    await page.goto("/payments?detail=pay-1");
    const form = page.getByRole("form", { name: "Request refund" });
    await expect(form.getByText(/MFA step-up/)).toBeVisible();
    await form.getByLabel("Override the refund policy").check();
    await form.getByLabel(/Reason/).fill("too short");
    await form.getByRole("button", { name: "Request refund" }).click();
    await expect(form.getByText(/An override needs a reason of at least 10 characters/).first()).toBeVisible();
    await form.getByLabel(/Reason/).fill("Owner approved after dispute");
    await form.getByRole("button", { name: "Request refund" }).click();
    await expect(page.getByText("Refund requested")).toBeVisible();
    expect(d.consoleErrors).toEqual([]);
  });

  test("booking wizard shows dues and accepts a part payment", async ({ page }) => {
    const d = watch(page);
    await login(page, "/bookings/new");
    await pick(page, "Customer", /Asha Kulkarni/);
    await nextBtn(page).click();
    await pick(page, "Station", /PC 3/);
    await nextBtn(page).click();
    await nextBtn(page).click();
    await pick(page, "Game", "Tactical Squad");
    await nextBtn(page).click();
    await nextBtn(page).click();
    await page.getByLabel("Duration (minutes)").fill("60");
    await nextBtn(page).click();
    await expect(page.getByRole("group", { name: "Itemized quote" })).toContainText("Total");
    await nextBtn(page).click();
    await expect(page.getByText(/outstanding dues|Total due:/i).first()).toBeVisible();
    await page.getByLabel("Amount to pay now").fill("0.50");
    await expect(page.getByTestId("remaining-due")).toBeVisible();
    await page.getByLabel("Amount to pay now").fill("99999999");
    await page.getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByText("Cannot exceed the total to pay")).toBeVisible();
    await page.getByLabel("Amount to pay now").fill("0.50");
    await pick(page, "Payment method", "UPI");
    await page.getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByText(/part payment is for cash only/)).toBeVisible();
    await pick(page, "Payment method", "Cash");
    await page.getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByRole("heading", { name: "Booking created" })).toBeVisible();
    expect(d.consoleErrors).toEqual([]);
  });

  test("quote shows the exact tariff note and a server reward preview with its rules", async ({ page }) => {
    const d = watch(page);
    await login(page, "/bookings/new");
    await pick(page, "Customer", /Asha Kulkarni/);
    await nextBtn(page).click();
    await pick(page, "Station", /PC 3/);
    await nextBtn(page).click();
    await nextBtn(page).click();
    await pick(page, "Game", "Tactical Squad");
    await nextBtn(page).click();
    await nextBtn(page).click();
    await page.getByLabel("Duration (minutes)").fill("60");
    await nextBtn(page).click();
    const benefits = page.getByTestId("quote-benefits");
    await expect(benefits).toContainText("Nothing is rounded or prorated");
    await expect(page.getByRole("list", { name: "Reward rules" })).toContainText("Earliest-expiring reward minutes are redeemed first");
    await page.getByLabel("Reward minutes to use").fill("30");
    await page.getByRole("button", { name: "Refresh quote" }).click();
    await expect(benefits).toContainText("30 min of reward minutes");
    await expect(benefits).toContainText("Reward minutes applied");
    expect(d.consoleErrors).toEqual([]);
  });
});

import { expect, test } from "@playwright/test";
import { login, watch } from "./helpers";

test.setTimeout(120_000);

test("pricing one-page engine: sections, grid price and dropdown relations", async ({ page }) => {
  const d = watch(page);
  await login(page);
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Pricing", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pricing" })).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Pricing sections" });
  for (const s of ["Time & billing", "Stations", "Accessories", "Games", "Bundles", "Prices", "Loyalty", "Plans"]) {
    await expect(nav.getByRole("link", { name: s, exact: true })).toBeVisible();
  }
  await nav.getByRole("link", { name: "Prices", exact: true }).click();
  // The grid lists every party size the chosen station seats, so a row is filled in directly.
  await page.getByLabel("Console 1 2 players hour price", { exact: true }).fill("300");
  await page.getByLabel("Console 1 2 players 30 minute price", { exact: true }).fill("180");
  await page.getByRole("button", { name: "Preview impact" }).click();
  await expect(page.getByTestId("impact-preview")).toBeVisible();
  await page.getByRole("button", { name: "New accessory" }).click();
  await expect(page.getByRole("combobox", { name: /Pricing mode/ })).toBeVisible();
  expect(d.consoleErrors).toEqual([]);
  expect(d.failedRequests).toEqual([]);
});

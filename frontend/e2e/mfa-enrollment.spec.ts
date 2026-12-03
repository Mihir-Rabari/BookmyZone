import { expect, test } from "@playwright/test";
import { CREDS, login, watch } from "./helpers";

test("authenticator enrollment: password, QR drawn locally, backup codes, verify", async ({ page }) => {
  const d = watch(page);
  const external: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://localhost") && !r.url().startsWith("data:")) external.push(r.url());
  });
  await login(page);
  await page.goto("/settings");
  await expect(page.getByTestId("mfa-enrollment")).toBeVisible();
  // The demo session is already enrolled: turn it off first so the setup path is reachable.
  await page.getByRole("button", { name: "Turn off" }).click();
  await page.getByLabel(/Current password/).fill(CREDS.password);
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByText("Authenticator app turned off.")).toBeVisible();
  await expect(page.getByText("Authenticator app is not set up")).toBeVisible();

  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  await page.getByLabel(/Current password/).fill(CREDS.password);
  await page.getByRole("button", { name: "Continue" }).click();
  const qr = page.getByRole("img", { name: "QR code for your authenticator app" });
  await expect(qr).toBeVisible();
  expect(await qr.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
  await expect(page.getByRole("region", { name: "Backup codes" }).getByRole("listitem")).toHaveCount(4);
  await page.getByLabel("Authentication code").fill(CREDS.code);
  await page.getByRole("button", { name: "Verify and turn on" }).click();
  await expect(page.getByText(/Authenticator app is on\. Keep your backup codes/)).toBeVisible();
  expect(external, "no request left the origin").toEqual([]);
  expect(d.consoleErrors).toEqual([]);
  expect(d.failedRequests).toEqual([]);
});

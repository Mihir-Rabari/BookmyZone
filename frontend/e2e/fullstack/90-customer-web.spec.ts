import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { join, resolve } from "node:path";
import type { Page } from "@playwright/test";
import { expect, go, signIn, stack, test } from "./support";

// customer-web (Vite app, customer role, phone OTP) against the same real backend, after the admin specs set up the venue
// (stations, prices, working hours, games). Built for production and served by `vite preview`, which proxies /api to the API.
test.setTimeout(120_000);
test.describe.configure({ mode: "serial" });

const PORT = Number(process.env.FULLSTACK_CUSTOMER_PORT ?? "5175");
const dir = resolve(process.cwd(), "..", "customer-web");
const url = (path: string) => `http://localhost:${PORT}${path}`;
let server: ChildProcess | null = null;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  const env = { ...process.env, VITE_API_BASE: stack().apiURL };
  const build = spawnSync(join(dir, "node_modules/.bin/vite"), ["build"], { cwd: dir, env, encoding: "utf8" });
  if (build.status !== 0) throw new Error(`customer-web build failed: ${build.stderr || build.stdout}`);
  server = spawn(join(dir, "node_modules/.bin/vite"), ["preview", "--port", String(PORT), "--strictPort"], { cwd: dir, env, stdio: "ignore" });
  await expect.poll(async () => fetch(url("/login")).then((r) => r.status, () => 0), { timeout: 30_000 }).toBe(200);
});
test.afterAll(() => { server?.kill("SIGTERM"); });

async function signUpOrIn(page: Page, mode: "signup" | "login", phone: string) {
  await page.goto(url(`/${mode}`));
  if (mode === "signup") await page.getByPlaceholder("Your name").fill("Web Customer");
  await page.getByPlaceholder("98765 43210").fill(phone);
  await page.getByRole("button", { name: "Send OTP" }).click();
  // Development backend: no SMS provider, so the response carries the code and the app fills it in.
  await expect(page.getByText(/Dev mode: SMS is not sent/)).toBeVisible();
  await page.getByRole("button", { name: "Verify and continue" }).click();
  await expect(page).toHaveURL(url("/"));
}

test("customer web: sign up with OTP, every tab loads", async ({ page, diag }) => {
  await signUpOrIn(page, "signup", "9123456780");
  await expect(page.getByText("Plan your session")).toBeVisible();
  await diag.idle();
  // Through the app's own navigation (client routing), as a customer moves between tabs.
  const nav = page.getByRole("navigation", { name: "Main" }).first();
  for (const tab of ["Explore", "Bookings", "Profile", "Home"]) {
    await nav.getByRole("link", { name: tab }).click();
    await diag.idle();
  }
  // A hard reload of a deep link keeps the session.
  await page.goto(url("/bookings"));
  await diag.idle();
  await expect(page).toHaveURL(url("/bookings"));

  // Log out, then ask for a new code at once: the per-number cooldown answers 429 and the page says how long to wait.
  diag.allow(/429 .*otp\/request|console echo 429 \/api\/v1\/customer\/auth\/otp\/request/, "a second OTP within the 30 second cooldown is refused (expected)");
  await page.getByRole("button", { name: "Log out" }).first().click();
  await expect(page).toHaveURL(url("/login"));
  await page.getByPlaceholder("98765 43210").fill("9123456780");
  await page.getByRole("button", { name: "Send OTP" }).click();
  await expect(page.getByText(/Wait \d+ seconds/)).toBeVisible();
});

/** Books the first free slot of today (or the next day shown) in the customer wizard and returns on the confirmation screen. */
async function bookOnWeb(page: Page, pay: { method: "cash" } | { method: "upi"; utr: string }) {
  await page.goto(url("/book"));
  await page.getByRole("button", { name: "Find available slots" }).click();
  const slot = page.getByRole("button", { name: /free$/ }).first();
  await expect(slot).toBeVisible();
  await slot.click();
  // More than one station is free at that time: the customer picks one before continuing.
  const stations = page.getByLabel("Stations");
  if (await stations.isVisible().catch(() => false)) await stations.getByRole("button").first().click();
  await page.getByRole("button", { name: "Continue" }).click();
  const seePrice = page.getByRole("button", { name: "See price" });
  if (await seePrice.isVisible().catch(() => false)) await seePrice.click();
  if (pay.method === "cash") {
    await page.getByRole("button", { name: /Pay at venue/ }).click();
  } else {
    await page.getByRole("button", { name: /^UPI/ }).click();
    // A malformed UTR is refused before anything is sent.
    await page.getByPlaceholder("e.g. 412345678901").fill("12");
    await page.getByRole("button", { name: "Confirm booking" }).click();
    await expect(page.getByText(/Enter the 6 to 30 character UTR/)).toBeVisible();
    await page.getByPlaceholder("e.g. 412345678901").fill(pay.utr);
  }
  await page.getByRole("button", { name: "Confirm booking" }).click();
  await expect(page.getByRole("heading", { name: /Booking confirmed!|Slot held!/ })).toBeVisible();
}

test("customer web: book with pay at venue, open it, reload, cancel with a reason", async ({ page, diag }) => {
  await signUpOrIn(page, "signup", "9123456781");
  await diag.idle();
  await bookOnWeb(page, { method: "cash" });
  await page.getByRole("button", { name: "View booking" }).click();
  await expect(page.getByText("Reference")).toBeVisible();
  await diag.idle();
  await page.reload();
  await expect(page.getByText("Reference")).toBeVisible();
  await page.getByRole("button", { name: "Cancel booking" }).click();
  const yes = page.getByRole("button", { name: "Yes, cancel booking" });
  await expect(yes).toBeDisabled();
  await page.getByPlaceholder(/Tell the venue the reason/).fill("Plans changed");
  await yes.click();
  await expect(page.getByText("Cancelled").first()).toBeVisible();
  await diag.idle();
});

test("customer web: a UPI booking with a UTR is held until an admin confirms it, then shows confirmed", async ({ page, diag }) => {
  await signUpOrIn(page, "signup", "9123456782");
  await diag.idle();
  const utr = `CW${Date.now()}`.slice(0, 16);
  await bookOnWeb(page, { method: "upi", utr });
  await expect(page.getByRole("heading", { name: "Slot held!" })).toBeVisible();
  await expect(page.getByText("We have your UTR.")).toBeVisible();
  await page.getByRole("button", { name: "View booking" }).click();
  await expect(page.getByText("Awaiting payment").first()).toBeVisible();
  const bookingUrl = page.url();
  await diag.idle();

  // The admin app (other origin, own session) sees the customer's UTR on the payment case and confirms with it.
  await signIn(page, "owner");
  await go(page, "/attention", "Attention");
  const card = page.getByRole("list", { name: "Attention cases" }).getByRole("listitem").filter({ hasText: "Payment to confirm" }).filter({ hasText: "Web Customer" }).first();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Confirm payment" }).click();
  const dialog = page.getByRole("dialog", { name: "Confirm payment" });
  await expect(dialog).toContainText(utr);
  await dialog.getByRole("button", { name: "Use this UTR" }).click();
  await expect(dialog.getByLabel(/UTR number/)).toHaveValue(utr);
  await dialog.getByRole("button", { name: "Confirm payment" }).click();
  await expect(dialog).toBeHidden();
  await diag.idle();

  await page.goto(bookingUrl);
  await expect(page.getByText("Confirmed").first()).toBeVisible();
  await diag.idle();
});

import { expect, test as base, type Page } from "@playwright/test";
import { createHmac } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isBenignNavigationAbort, trackNavigation } from "../helpers";

export const WORK_DIR = process.env.FULLSTACK_DIR ?? "/projects/sandbox/.bmz-fullstack";
export type UserKey = "owner" | "manager";
export interface StackEnv {
  baseURL: string;
  apiURL: string;
  password: string;
  orgId: string;
  venueId: string;
  venue2Id: string;
  venueName: string;
  venue2Name: string;
  users: Record<UserKey, { email: string; name: string; role: string; venueId: string | null }>;
}
export const stack = (): StackEnv => JSON.parse(readFileSync(join(WORK_DIR, "env.json"), "utf8")) as StackEnv;

/** Where the run writes what it observed. The summary lands in docs/ so it can be committed. */
export const EVIDENCE_JSONL = join(WORK_DIR, "evidence.jsonl");
export const SCREENSHOT_DIR = join(process.cwd(), "docs", "fullstack-screenshots");

// ---- TOTP (RFC 6238, SHA-1, 6 digits, 30 s: what Better Auth's two-factor plugin issues) ----
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Decode(input: string): Buffer {
  let bits = "";
  for (const ch of input.replace(/=+$/, "").toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
export function totp(secret: string, at = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, "0");
}

const SECRETS = join(WORK_DIR, "totp-secrets.json");
export function saveSecret(user: UserKey, secret: string) {
  const all = existsSync(SECRETS) ? (JSON.parse(readFileSync(SECRETS, "utf8")) as Record<string, string>) : {};
  all[user] = secret;
  writeFileSync(SECRETS, JSON.stringify(all));
}
export function secretOf(user: UserKey): string {
  const all = JSON.parse(readFileSync(SECRETS, "utf8")) as Record<string, string>;
  if (!all[user]) throw new Error(`no authenticator secret for ${user}: run 00-auth first`);
  return all[user]!;
}

/**
 * Current TOTP code. It does not wait for a new 30 s window: the backend accepted a code that was already used
 * in the same window in every run so far (back to back sign ins of one user), and waiting made the run about five
 * times slower (21.8 min against 4.4 min measured). If a backend starts refusing replays, the sign in fails loudly.
 */
export async function freshCode(user: UserKey): Promise<string> {
  return totp(secretOf(user));
}

// ---- diagnostics: console errors and failed requests, per test and theme ----
export interface Allowed { pattern: RegExp; reason: string }
export interface Diag {
  /** Declare a failing request that the test provokes on purpose (for example a validation error). */
  allow(pattern: RegExp, reason: string): void;
  consoleErrors: string[];
  failedRequests: string[];
  allowed: { entry: string; reason: string }[];
  /** Resolves once no API request has been in flight for 400 ms. Call before navigating away so a test never aborts its own requests. */
  idle(): Promise<void>;
}

/** idle() of the page under test (one worker, one page per test): lets helpers settle before they navigate. */
let activeIdle: (() => Promise<void>) | null = null;
let pending: Promise<void>[] = [];

function attach(page: Page): Diag & { unexpected(): string[] } {
  const rules: Allowed[] = [];
  const d = { consoleErrors: [] as string[], failedRequests: [] as string[], allowed: [] as { entry: string; reason: string }[] };
  const record = (entry: string, bucket: string[]) => {
    const rule = rules.find((r) => r.pattern.test(entry));
    if (rule) d.allowed.push({ entry, reason: rule.reason });
    else bucket.push(entry);
  };
  const inflight = new Set<unknown>();
  const isApi = (u: string) => /\/api\//.test(new URL(u).pathname);
  page.on("request", (r) => { if (isApi(r.url())) inflight.add(r); });
  page.on("requestfinished", (r) => { inflight.delete(r); });
  page.on("requestfailed", (r) => { inflight.delete(r); });
  const navigating = trackNavigation(page);
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    // The browser echoes every failed fetch as "Failed to load resource ... status of N". Name it by status and
    // path so a provoked failure (allow rule "N .*path") covers both the response and its console echo.
    const echo = /Failed to load resource: the server responded with a status of (\d+)/.exec(m.text());
    const path = (() => { try { return new URL(m.location().url).pathname; } catch { return m.location().url; } })();
    record(echo ? `console echo ${echo[1]} ${path}` : `console: ${m.text()}`, d.consoleErrors);
  });
  page.on("pageerror", (e) => record(`pageerror: ${e.message}`, d.consoleErrors));
  page.on("requestfailed", (r) => {
    const t = r.failure()?.errorText;
    if (isBenignNavigationAbort(r.method(), r.url(), t, navigating())) return;
    record(`${r.method()} ${new URL(r.url()).pathname} ${t}`, d.failedRequests);
  });
  const bodies: Promise<void>[] = [];
  page.on("response", (r) => {
    if (r.status() < 400) return;
    const head = `${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`;
    // The error body (code and message) goes into the entry so the evidence names the cause.
    bodies.push(r.text().then((t) => record(`${head} ${t.replace(/\s+/g, " ").slice(0, 220)}`, d.failedRequests), () => record(head, d.failedRequests)));
  });
  pending = bodies;
  activeIdle = () => idleNow();
  // Condition poll, not a fixed sleep: returns once no request has been in flight for four consecutive 100 ms samples
  // (bounded at 20 s). Playwright has no "network idle" for in-page fetches issued after load.
  const idleNow = async () => {
    let quiet = 0;
    for (let i = 0; i < 200 && quiet < 4; i++) {
      quiet = inflight.size === 0 ? quiet + 1 : 0;
      await page.waitForTimeout(100);
    }
  };
  return Object.assign(d, {
    allow: (pattern: RegExp, reason: string) => { rules.push({ pattern, reason }); },
    unexpected: () => [...d.consoleErrors, ...d.failedRequests],
    idle: idleNow,
  });
}

export type Theme = "light" | "dark";
export const test = base.extend<{ diag: Diag; theme: Theme }>({
  theme: ["light", { option: true }],
  diag: [async ({ page }, use, info) => {
    const d = attach(page);
    await use(d);
    await Promise.all(pending);
    mkdirSync(dirname(EVIDENCE_JSONL), { recursive: true });
    appendFileSync(
      EVIDENCE_JSONL,
      JSON.stringify({ test: info.title, file: info.file.split("/").pop(), status: info.status, consoleErrors: d.consoleErrors, failedRequests: d.failedRequests, allowed: d.allowed }) + "\n",
    );
    // A provoked failure is listed in the evidence file; anything else fails the test.
    expect(d.unexpected(), "unexpected console errors or failed requests").toEqual([]);
  }, { auto: true }],
});
export { expect };

export async function setTheme(page: Page, theme: Theme) {
  await page.getByRole("radio", { name: theme === "dark" ? "Dark theme" : "Light theme" }).first().click();
  await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^(?!.*dark)/);
}

export async function signIn(page: Page, user: UserKey, next?: string) {
  const env = stack();
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel("Email").fill(env.users[user].email);
  await page.getByLabel("Password").fill(env.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Authentication code").fill(await freshCode(user));
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
}

export async function shot(page: Page, name: string, theme: Theme) {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: join(SCREENSHOT_DIR, `${name}-${theme}.png`), fullPage: false });
}

export async function pick(page: Page, label: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

/** Opens a screen through the sidebar so the client router path is exercised too. */
export async function go(page: Page, path: string, title: string | RegExp) {
  await activeIdle?.();
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

export const localInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Names of the records a theme run creates. The two theme runs share one database, so names differ. */
export const names = (theme: Theme) => {
  const t = theme === "dark" ? "Dk" : "Lt";
  return { type: `PS5 ${t}`, s1: `Zone ${t}1`, s2: `Zone ${t}2`, game: `Racer ${t}`, accessory: `Wheel ${t}`, asset: `Headset ${t}`, customer: `Asha ${t}` };
};

/** Publishing asks how to treat affected bookings only when the preview found some. */
export async function chooseKeepIfAsked(page: Page) {
  const box = page.getByRole("combobox", { name: /How should affected bookings/ });
  if (await box.isVisible()) await pick(page, /How should affected bookings/, /Keep affected bookings/);
}

export interface BookOpts {
  customer: string;
  station: string;
  game: string;
  method?: string | RegExp;
  /** Default true: a walk-in starting now. False moves the start `days` days ahead, on the 15 minute grid. */
  walkIn?: boolean;
  days?: number;
  accessory?: string;
  players?: number;
  paidNow?: string;
  reward?: string;
  theme?: Theme;
  shotName?: string;
}

/** Moves the Start input (venue local "YYYY-MM-DDTHH:MM") ahead by whole days and up to the next 15 minute boundary. */
async function startPlusDays(page: Page, days: number): Promise<string> {
  const input = page.getByRole("textbox", { name: "Start", exact: true });
  const [date, time] = (await input.inputValue()).split("T");
  const d = new Date(`${date}T${time}:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  d.setUTCMinutes(Math.ceil(d.getUTCMinutes() / 15) * 15, 0, 0);
  const iso = d.toISOString();
  await input.fill(iso.slice(0, 16));
  return iso.slice(0, 10);
}

/** Wizard step 1: type to find the customer, then pick the first match. Leaves the page on step 2. */
export async function pickCustomer(page: Page, name: string) {
  await page.getByLabel(/Find customer/).fill(name);
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
  await expect(page.getByText(/Step 2 of 2/)).toBeVisible();
}

/** Names of the stations the station dropdown offers right now. */
export async function stationChoices(page: Page): Promise<string[]> {
  await page.getByRole("combobox", { name: /^Station/ }).click();
  await expect(page.getByRole("option").first().or(page.getByText(/No station is free|venue is closed/))).toBeVisible();
  const names = await page.getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  return names;
}

/** Drives the two step wizard to the booking detail page. Returns the booking date (venue local, YYYY-MM-DD) and the quote text. */
export async function bookFast(page: Page, o: BookOpts): Promise<{ date: string; quote: string }> {
  await go(page, "/bookings/new", /New booking/);
  await pickCustomer(page, o.customer);
  let date = "";
  if (o.walkIn === false || o.days) date = await startPlusDays(page, o.days ?? 1);
  await page.getByLabel("Duration (minutes)").fill("60");
  await pick(page, /^Station/, o.station);
  await page.getByLabel("Number of players").fill(String(o.players ?? 2));
  await pick(page, /^Game/, o.game);
  if (o.accessory) await pick(page, /Accessory/, o.accessory);
  if (o.reward || o.paidNow) await page.getByText("Rewards and part payment").click();
  if (o.reward) {
    await page.getByLabel(/Reward minutes to use/).fill(o.reward);
    await expect(page.getByTestId("quote-benefits")).toContainText("Reward minutes applied");
  }
  const quote = page.getByRole("group", { name: "Itemized quote" });
  await expect(quote).toContainText("Total");
  const quoteText = await quote.innerText();
  if (o.shotName && o.theme) await shot(page, `${o.shotName}-quote`, o.theme);
  if (o.method) await pick(page, "Payment method", o.method);
  if (o.paidNow) {
    await page.getByLabel(/Amount to pay now/).fill(o.paidNow);
    await expect(page.getByTestId("remaining-due")).toBeVisible();
  }
  await page.getByRole("button", { name: "Book", exact: true }).click();
  // Creating a booking opens its detail page.
  await expect(page.getByRole("heading", { level: 1, name: `Booking for ${o.customer}` })).toBeVisible();
  await activeIdle?.();
  return { date, quote: quoteText };
}

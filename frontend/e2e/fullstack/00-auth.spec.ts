import { expect, saveSecret, signIn, stack, test, type UserKey } from "./support";

// First sign in of an account without an authenticator: the backend answers 401 MFA_REQUIRED
// (reason enrollment_required) until TOTP is set up. The UI must lead the person through setup.
test.describe.configure({ mode: "serial" });

for (const user of ["owner", "manager", "desk"] as UserKey[]) {
  test(`${user}: password sign in leads to authenticator setup, then to the app`, async ({ page, diag }) => {
    const env = stack();
    diag.allow(/401 .*\/api\/v1\/admin\/(me|venues)/, "backend answers 401 MFA_REQUIRED until TOTP is enrolled (expected, reason enrollment_required)");
    await page.goto("/login");
    await page.getByLabel("Email").fill(env.users[user].email);
    await page.getByLabel("Password").fill("definitely-wrong-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    diag.allow(/401 .*\/api\/auth\/sign-in\/email/, "wrong password is refused with 401 (expected)");
    await expect(page.getByText("The email or password is not correct.")).toBeVisible();
    await page.getByLabel("Password").fill(env.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/mfa\/setup/);
    await page.getByRole("button", { name: "Set up authenticator app" }).click();
    await page.getByLabel(/Current password/).fill(env.password);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
    const secret = (await page.getByTestId("mfa-secret").innerText()).trim();
    saveSecret(user, secret);
    const { totp } = await import("./support");
    await page.getByLabel("Authentication code").fill(totp(secret));
    await page.getByRole("button", { name: "Verify and turn on" }).click();
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(page).toHaveURL(/\/overview/);
  });
}

test("owner: sign out, then sign in again with the authenticator code", async ({ page }) => {
  await signIn(page, "owner");
  await expect(page).toHaveURL(/\/overview/);
});

test("wrong authenticator code is refused and the right one is accepted", async ({ page, diag }) => {
  const env = stack();
  await page.goto("/login");
  await page.getByLabel("Email").fill(env.users.manager.email);
  await page.getByLabel("Password").fill(env.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/mfa/);
  diag.allow(/\/api\/auth\/two-factor\/verify-totp/, "a wrong code is refused (expected)");
  await page.getByLabel("Authentication code").fill("000000");
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  const { freshCode } = await import("./support");
  await page.getByLabel("Authentication code").fill(await freshCode("manager"));
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
});

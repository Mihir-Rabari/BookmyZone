import { expect, freshCode, go, stack, signIn, test } from "./support";

// U-13 against the real backend: the owner resets the manager's password (step-up, reason), sees the temporary password once,
// and the manager signs in with it. Runs after every other spec that signs the manager in, because the manager's password changes.
test.setTimeout(90_000);

test("an administrator resets another administrator's password; the temporary password works once shown", async ({ page, diag }) => {
  const env = stack();
  await signIn(page, "manager");
  await diag.idle();
  const me = (await (await page.request.get("/api/v1/admin/me")).json()) as { userId: string };
  expect(me.userId).toMatch(/^[0-9a-f-]{36}$/);
  await page.context().clearCookies();

  await signIn(page, "owner");
  await go(page, "/settings", "Settings");
  const form = page.getByRole("form", { name: "Reset an administrator password" });
  await form.getByLabel(/Administrator user id/).fill(me.userId);
  await form.getByLabel(/^Reason/).fill("Manager forgot the password (fullstack test)");
  await form.getByRole("button", { name: "Reset password" }).click();
  const temp = form.getByTestId("temporary-password");
  await expect(temp).toBeVisible();
  const password = (await temp.innerText()).trim();
  expect(password.length).toBeGreaterThanOrEqual(12);
  await expect(form.getByTestId("temp-password-warning")).toContainText("must choose their own password");
  await expect(form.getByRole("button", { name: "Copy password" })).toBeVisible();
  await diag.idle();
  // Shown once: a reload does not show it again.
  await diag.idle();
  await page.reload();
  await expect(page.getByRole("form", { name: "Reset an administrator password" })).toBeVisible();
  await expect(page.getByTestId("temporary-password")).toHaveCount(0);
  await diag.idle();
  await page.context().clearCookies();

  // The old password no longer works, the temporary one does (the authenticator stays enrolled).
  diag.allow(/\/api\/auth\/sign-in\/email/, "the old password is refused after the reset (expected)");
  await page.goto("/login");
  await page.getByLabel("Email").fill(env.users.manager.email);
  await page.getByLabel("Password").fill(env.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Authentication code").fill(await freshCode("manager"));
  await page.getByRole("button", { name: "Verify" }).click();
  // The temporary password only opens the change-password screen (go-live): the administrator chooses their own password first.
  const change = page.getByRole("form", { name: "Change password" });
  await expect(change).toBeVisible();
  const own = `Own-${Date.now()}-pass`;
  await change.getByLabel("Temporary password").fill(password);
  await change.getByLabel(/^New password/).fill(own);
  await change.getByLabel("Confirm new password").fill(own);
  await change.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
});

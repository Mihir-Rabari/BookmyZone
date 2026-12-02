import { test } from "@playwright/test";
import { login, setTheme } from "./helpers";

const SIZES = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 820, height: 1180 },
  { name: "mobile", width: 390, height: 844 },
];

// Evidence screenshots (written to e2e/screenshots, not committed).
test.describe("screenshots", () => {
  for (const size of SIZES) {
    for (const theme of ["light", "dark"] as const) {
      test(`${size.name} ${theme}`, async ({ page }) => {
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto("/login");
        await setTheme(page, theme);
        await page.screenshot({ path: `e2e/screenshots/login-${size.name}-${theme}.png` });
        await page.goto("/dev/showcase");
        await page.getByRole("heading", { name: "Component showcase" }).waitFor();
        await page.screenshot({ path: `e2e/screenshots/showcase-${size.name}-${theme}.png`, fullPage: true });
        await login(page, "/overview").catch(() => undefined);
        await page.screenshot({ path: `e2e/screenshots/overview-${size.name}-${theme}.png` });
      });
    }
  }
});

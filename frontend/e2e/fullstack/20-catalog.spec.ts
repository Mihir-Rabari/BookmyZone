import { expect, go, localInput, names, pick, setTheme, shot, signIn, test, type Theme } from "./support";

test.setTimeout(60_000);

for (const theme of ["light", "dark"] as Theme[]) {
  const n = names(theme);
  test.describe.serial(`catalog ${theme}`, () => {
    test(`station types, stations, games, accessories (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);

      await go(page, "/station-types", "Station Types");
      await page.getByRole("button", { name: "New station type" }).click();
      await page.getByLabel("Name").fill(n.type);
      await page.getByRole("button", { name: "Create station type" }).click();
      await expect(page.getByRole("table", { name: /Station type list/ })).toContainText(n.type);

      await go(page, "/stations", "Stations");
      for (const name of [n.s1, n.s2]) {
        await page.getByRole("button", { name: "New station" }).click();
        await page.getByLabel("Name").fill(name);
        await pick(page, /Station type/, n.type);
        await page.getByLabel(/Player capacity/).fill("4");
        await page.getByLabel("Price per hour").fill("100");
        await page.getByRole("button", { name: "Create station" }).click();
        await expect(page.getByRole("table", { name: "Station list" })).toContainText(name);
      }
      await page.getByRole("button", { name: `Edit ${n.s2}` }).click();
      await page.getByLabel("Name").fill(`${n.s2} B`);
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page.getByRole("table", { name: "Station list" })).toContainText(`${n.s2} B`);
      await shot(page, "catalog-stations", theme);

      await go(page, "/games", "Games");
      await page.getByRole("button", { name: "New game" }).click();
      await page.getByLabel("Name").fill(n.game);
      await page.getByRole("checkbox", { name: n.type, exact: true }).check();
      // A game is priced in its own dialog (add-on is the default mode); the hour price is required.
      await page.getByLabel("Price per hour").fill("10");
      await page.getByRole("button", { name: "Create game" }).click();
      await expect(page.getByRole("table", { name: "Game list" })).toContainText(n.game);

      await go(page, "/accessories", "Accessories");
      await page.getByRole("button", { name: "New accessory" }).click();
      await page.getByLabel("Name").fill(n.accessory);
      await page.getByLabel(/Total stock/).fill("3");
      // Without a compatible station type the backend offers no slot with this accessory (found by the round 3 run).
      await page.getByRole("checkbox", { name: n.type, exact: true }).check();
      // An add-on needs its hour price; the dialog publishes it to the pricing tariff (otherwise quotes answer 422 PRICE_MISSING).
      await page.getByLabel("Price per hour").fill("10");
      await page.getByRole("button", { name: "Create accessory" }).click();
      await expect(page.getByRole("table", { name: "Accessory list" })).toContainText(n.accessory);
      void diag;
    });

    test(`archive impact and restore (${theme})`, async ({ page }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/station-types", "Station Types");
      await page.getByRole("button", { name: `Archive ${n.type}` }).click();
      await expect(page.getByText(/active stations use this type/)).toBeVisible();
      await page.getByRole("button", { name: "Cancel" }).click();
      await go(page, "/games", "Games");
      await page.getByRole("button", { name: `Archive ${n.game}` }).click();
      await page.getByRole("button", { name: "Archive game" }).click();
      await pick(page, "Status", "Archived");
      await expect(page.getByRole("table", { name: "Game list" })).toContainText(n.game);
      await page.getByRole("button", { name: `Restore ${n.game}` }).click();
      await pick(page, "Status", "Active");
      await expect(page.getByRole("table", { name: "Game list" })).toContainText(n.game);
    });

    test(`inventory and maintenance (${theme})`, async ({ page, diag }) => {
      await signIn(page, "owner");
      await setTheme(page, theme);
      await go(page, "/inventory", "Inventory");
      await page.getByRole("tab", { name: "Categories" }).click();
      await page.getByRole("button", { name: "New category" }).click();
      await page.getByLabel("Name").fill(`Peripherals ${theme}`);
      await page.getByRole("button", { name: "Create category" }).click();
      await expect(page.getByRole("table", { name: "Asset categories" })).toContainText(`Peripherals ${theme}`);
      await page.getByRole("tab", { name: "Assets" }).click();
      await page.getByRole("button", { name: "New asset" }).click();
      await page.getByLabel("Name").fill(n.asset);
      await pick(page, /Category/, `Peripherals ${theme}`);
      await pick(page, /Condition/, "Good");
      await page.getByLabel("Serial number").fill(`SN-${theme}`);
      await page.getByRole("button", { name: "Create asset" }).click();
      await expect(page.getByRole("table", { name: "Assets" })).toContainText(`SN-${theme}`);
      await shot(page, "catalog-inventory", theme);

      await go(page, "/maintenance", "Maintenance");
      await page.getByRole("button", { name: "New maintenance window" }).click();
      const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
      await page.getByLabel("Name").fill(`Check ${theme}`);
      await pick(page, /Station/, n.s1);
      await page.getByLabel("Starts").fill(localInput(new Date(hour.getTime() + (theme === "dark" ? 900 : 700) * 60_000)));
      await page.getByLabel("Ends").fill(localInput(new Date(hour.getTime() + (theme === "dark" ? 960 : 760) * 60_000)));
      await diag.idle();
      await page.getByRole("button", { name: "Create maintenance window" }).click();
      await expect(page.getByRole("table", { name: "Maintenance window list" })).toContainText(`Check ${theme}`);
    });
  });
}

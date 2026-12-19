import { expect, test } from "@playwright/test";
import { demoLogin, expectNoPageHorizontalOverflow } from "./helpers";

test.describe("scanner center", () => {
  test("pauses hidden scans and coalesces wake-ups while a snapshot is pending", async ({ page }) => {
    await demoLogin(page, "member");
    let scans = 0;
    const pending = Promise.withResolvers<void>();
    await page.route("**/api/scanner?*", async (route) => {
      scans++;
      if (scans > 1) await pending.promise;
      await route.continue();
    });
    await page.clock.install();
    await page.goto("/scanner");
    await expect(page.getByRole("button", { name: "Select ABCD" })).toBeVisible();
    expect(scans).toBe(1);
    try {
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.clock.fastForward(65_000);
      await page.evaluate(() => {
        Reflect.deleteProperty(document, "hidden");
        document.dispatchEvent(new Event("visibilitychange"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect.poll(() => scans).toBe(2);
      await page.clock.fastForward(21_000);
      expect(scans).toBe(2);
    } finally {
      pending.resolve();
    }
  });

  test("loads momentum and desk scanners from a server snapshot", async ({ page }) => {
    await demoLogin(page, "member");
    await page.goto("/scanner");
    await expect(page.getByRole("heading", { name: "Scanner Center" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Scanner Center" })).toBeVisible();
    await expect(page.getByText(/polling|mock|not a live socket|not live|not SIP/i).first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole("button", { name: /ross.*warrior trading/i })).toBeVisible();
    await expect(page.getByRole("button", { name: "Desk Intelligence" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Select ABCD" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Select ABCD" }).click();
    await expect(page.getByRole("heading", { name: /ABCD · event detail/i })).toBeVisible();
    await expect(page.getByText(/FDA clearance|Confirmed catalyst/i).first()).toBeVisible();
    const tapeItems = page.getByRole("list").getByRole("listitem");
    await expect.poll(async () => tapeItems.count()).toBeGreaterThan(8);
    await page.getByRole("button", { name: "Desk Intelligence" }).click();
    await expect(page).toHaveURL(/system=desk/);
    await expect(page.getByRole("navigation", { name: "Scanner strategies" })).toBeVisible();
    await expectNoPageHorizontalOverflow(page);
  });

  test("session presets change the strategy set without overflowing", async ({ page }) => {
    await demoLogin(page, "member");
    await page.goto("/scanner?system=momentum&preset=premarket");
    await expect(page.getByRole("heading", { name: "Scanner Center" })).toBeVisible();
    await page.getByRole("button", { name: "After Hours" }).click();
    await expect(page).toHaveURL(/preset=after_hours/);
    await expect(page.getByRole("navigation", { name: "Scanner strategies" })).toBeVisible();
    await expectNoPageHorizontalOverflow(page);
  });
});

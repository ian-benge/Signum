import { expect, test } from "@playwright/test";
import { demoLogin } from "./helpers";

test("Market Pulse compares SPY and QQQ and expands the chosen chart", async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1440, height: 1200 });
  await demoLogin(page, "member");
  const panel = page.locator("#market-pulse");
  const spy = panel.getByRole("region", { name: "SPY intraday chart" });
  const qqq = panel.getByRole("region", { name: "QQQ intraday chart" });
  await expect(spy.getByRole("img", { name: /SPY 5-minute/ })).toBeVisible({
    timeout: 20000,
  });
  await expect(qqq.getByRole("img", { name: /QQQ 5-minute/ })).toBeVisible({
    timeout: 20000,
  });
  await expect(panel.getByText("Factors", { exact: true })).toHaveCount(0);
  await expect(
    panel.getByRole("region", { name: "Book earnings this week" }),
  ).toBeVisible();
  await expect(panel.getByRole("region", { name: "Next risk" })).toBeVisible();
  const left = (await spy.boundingBox())!;
  const right = (await qqq.boundingBox())!;
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  expect(left.y).toBe(right.y);
  await expect(
    panel.getByRole("img", { name: /Market Pulse 1D path/ }),
  ).toBeVisible({ timeout: 30000 });
  await expect(panel.getByText(/Checking this week/)).toHaveCount(0);
  await panel.evaluate((n) =>
    n.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await panel.screenshot({ path: ".next-e2e/pulse-desktop.png" });
  for (const range of ["WTD", "MTD", "3M", "6M", "1Y"]) {
    await panel.getByRole("button", { name: range, exact: true }).click();
    for (const symbol of ["SPY", "QQQ"]) {
      // No bars yet before the first regular session of a week or month.
      if (range === "WTD" || range === "MTD") {
        await expect(
          panel
            .getByRole("region", { name: symbol + " " + range + " chart" })
            .getByRole("img")
            .or(
              panel
                .getByRole("region", { name: symbol + " " + range + " chart" })
                .getByText("No prices available for this period."),
            ),
        ).toBeVisible({ timeout: 20000 });
        continue;
      }
      await expect(
        panel.getByRole("img", {
          name: new RegExp(symbol + " " + range + " prices"),
        }),
      ).toBeVisible({ timeout: 20000 });
    }
  }
  await panel.evaluate((n) =>
    n.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await panel.screenshot({ path: ".next-e2e/pulse-year.png" });
  await expect(
    panel.getByRole("img", { name: /Market Pulse 1Y path/ }),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Expand SPY chart" }).click();
  const expanded = page.getByRole("dialog", { name: "SPY price chart" });
  await expect(
    expanded.getByRole("button", { name: "1Y", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(expanded).toHaveCount(0);
  await panel.getByRole("button", { name: "1D", exact: true }).click();
  await qqq.getByRole("button", { name: "Expand QQQ chart" }).click();
  await expect(
    page.getByRole("dialog", { name: "QQQ price chart" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(qqq.getByRole("button")).toBeFocused();
  await page.setViewportSize({ width: 375, height: 1100 });
  await expect
    .poll(async () => (await qqq.boundingBox())!.y)
    .toBeGreaterThan((await spy.boundingBox())!.y);
  expect(
    await panel.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await panel.evaluate((n) =>
    n.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  await panel.screenshot({ path: ".next-e2e/pulse-mobile.png" });
});

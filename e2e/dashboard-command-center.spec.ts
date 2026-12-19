import { expect, test } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { demoLogin, expectNoPageHorizontalOverflow } from "./helpers";

const outputDir = path.join(
  process.cwd(),
  process.env.PLAYWRIGHT_SCREENSHOT_DIR ?? "docs/ui-screenshots",
  "market-dashboard",
);

test.beforeAll(async () => {
  await mkdir(outputDir, { recursive: true });
});

test("command center composes pulse, book, movers, and catalysts", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 1100 });
  await demoLogin(page, "member");
  await page.goto("/dashboard?state=fresh");

  await expect(
    page.getByRole("heading", { name: "Market Overview" }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Attention" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Book impact" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Desk intelligence" }),
  ).toBeVisible();
  await expect(page.getByText("Pulse history", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Watchlists, themes, and tape" }),
  ).toBeVisible();
  const tickerBox = await page
    .getByRole("region", { name: "Watchlists, themes, and tape" })
    .boundingBox();
  expect(tickerBox?.x).toBeGreaterThanOrEqual(215);
  await expect(
    page.getByRole("heading", { name: "Name in focus" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Daily gainers and losers" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Earnings risk" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "CME FedWatch" }),
  ).toBeVisible();
  await expect(
    page.locator("#fedwatch").getByText(/Demo mode does not call CME FedWatch/),
  ).toBeVisible({ timeout: 15_000 });
  await expectNoPageHorizontalOverflow(page);

  await page.screenshot({
    path: path.join(outputDir, "desktop-1440-command-center.png"),
    fullPage: true,
  });
});

test("a deep link opens the expanded price chart on small screens", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 375, height: 812 });
  await demoLogin(page, "member");
  await page.goto("/dashboard?state=fresh&symbol=TSLA&chart=1");

  await expect(page.locator("#primary-market-chart-panel")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Chart", exact: true })).toHaveCount(0);
  const chart = page.getByRole("dialog", { name: "TSLA price chart" });
  await expect(chart.getByRole("tab", { name: "TSLA" })).toBeVisible();
  await expect(chart.getByRole("img", { name: /TSLA 1D intraday series/ })).toBeVisible({ timeout: 15_000 });
  await chart.getByRole("button", { name: "3M", exact: true }).click();
  await expect(
    chart.getByRole("img", { name: /TSLA 3M daily series/ }),
  ).toBeVisible({
    timeout: 15_000,
  });
  await expectNoPageHorizontalOverflow(page);
  await chart.getByRole("button", { name: "Close chart" }).click();
  await expect(chart).toHaveCount(0);
});

test("explicit chart links from research open the requested chart once", async ({ page }) => {
  await demoLogin(page, "member");
  await page.goto("/dashboard?symbol=QQQ&chart=1");
  const dialog = page.getByRole("dialog", { name: "QQQ price chart" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close chart" }).click();
  await expect(page).toHaveURL(/\/dashboard\?symbol=QQQ$/);
  await expect(page.getByRole("heading", { name: "Market Overview" })).toBeVisible();
});

test("ticker previews follow hover without changing the dashboard selection", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 950 });
  await demoLogin(page, "member");
  await page.goto("/dashboard?state=fresh&symbol=TSLA");
  const watchlist = page.getByRole("region", { name: "Watchlist table" });
  const ticker = watchlist.getByRole("button", { name: "Select IWM" });
  await ticker.hover();
  const preview = page.getByRole("region", { name: "IWM chart preview" });
  await expect(preview.getByRole("img", { name: /IWM 5-minute prices/ })).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/symbol=TSLA/);
  await preview.hover();
  await preview.getByRole("button", { name: "Expand" }).click();
  const chart = page.getByRole("dialog", { name: "IWM price chart" });
  await expect(chart.getByRole("button", { name: "5m resolution", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(chart.getByRole("button", { name: "Extended hours" })).toHaveAttribute("aria-pressed", "true");
  await chart.getByRole("button", { name: /Indicators/ }).click();
  await expect(chart.getByRole("button", { name: /Indicators/ })).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(chart).toHaveCount(0);
  await expect(page).toHaveURL(/symbol=TSLA/);
  await ticker.click();
  await expect(page).toHaveURL(/symbol=IWM/);
  const news = page.locator("#material-news [data-chart-symbol]").first();
  await news.hover();
  const symbol = await news.getAttribute("data-chart-symbol");
  await expect(page.getByRole("region", { name: `${symbol} chart preview` })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: /chart preview/ })).toHaveCount(0);
});

test("keyboard users can inspect both sessions and return to the original ticker", async ({ page }, testInfo) => {
  await demoLogin(page, "member");
  await page.goto("/dashboard?state=fresh");
  // Demo history normally contains regular hours only.
  await page.route("**/api/market/bars?**", (route) => {
    const ticker = new URL(route.request().url()).searchParams.get("symbol");
    const bars = Array.from({ length: 144 }, (_, i) => ({
      ticker, interval: "5m", barStart: new Date(Date.UTC(2025, 11, 18, 9, 5 * i)).toISOString(),
      close: 100 + Math.sin(i * 0.25) + Math.cos(i * 0.82) * 0.35 + i / 40,
    }));
    return route.fulfill({ json: { source: "fixtures", bars } });
  });
  const ticker = page.getByRole("region", { name: "Watchlist table" })
    .getByRole("button", { name: "Select IWM" });
  await page.keyboard.press("Tab");
  await ticker.scrollIntoViewIfNeeded();
  await ticker.focus();
  const preview = page.getByRole("region", { name: "IWM chart preview" });
  await expect(preview.getByText("Pre-market", { exact: true })).toBeVisible();
  await expect(preview.getByText("Regular session")).toBeVisible();
  await preview.screenshot({ path: testInfo.outputPath("session-preview.png") });
  await ticker.press("ArrowDown");
  await expect(preview.getByRole("button", { name: "Expand" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(preview.getByRole("link", { name: "Why moving" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(ticker).toBeFocused();
});

test.describe("touch dashboard", () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 } });
  test("a tap on a ticker shows a preview that fits a phone", async ({ page }) => {
    await demoLogin(page, "member");
    await page.goto("/dashboard?state=fresh");
    const ticker = page.getByRole("region", { name: "Watchlist table" })
      .getByRole("button", { name: "Select IWM" });
    await ticker.tap();
    const preview = page.getByRole("region", { name: "IWM chart preview" });
    await expect(preview).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveURL(/symbol=IWM/);
    await preview.getByRole("button", { name: "Expand" }).tap();
    await expect(page.getByRole("dialog", { name: "IWM price chart" })).toBeVisible();
  });
});

test("scrolling past either edge of Coverage continues scrolling the dashboard", async ({ page }) => {
  await demoLogin(page, "member");
  const table = page.getByRole("region", { name: "Watchlist table" });
  // Ensure a short demo watchlist still overflows the table.
  await page.addStyleTag({ content: '[aria-label="Watchlist table"] { height: 180px; }' });

  for (const direction of [1, -1]) {
    const start = await table.evaluate((node, direction) => {
      node.scrollIntoView({ block: "center", behavior: "instant" });
      node.scrollTop = direction === 1 ? node.scrollHeight : 0;
      return { pageY: window.scrollY, tableY: node.scrollTop };
    }, direction);
    if (direction === 1) expect(start.tableY).toBeGreaterThan(0);

    await table.hover();
    await page.mouse.wheel(0, direction * 140);
    await expect.poll(async () => {
      const pageY = await page.evaluate(() => window.scrollY);
      return (pageY - start.pageY) * direction;
    }).toBeGreaterThan(0);
    // Scroll offsets can be fractional while scrollHeight/clientHeight are rounded.
    const distanceFromEdge = await table.evaluate((node, direction) =>
      direction === 1
        ? node.scrollHeight - node.clientHeight - node.scrollTop
        : node.scrollTop, direction);
    expect(Math.abs(distanceFromEdge)).toBeLessThanOrEqual(1);
  }
});

test("ticker previews link to news and coverage", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await demoLogin(page, "member");
  await page.goto("/dashboard?state=fresh");

  const preview = page.getByRole("region", { name: "IWM chart preview" });
  const iwm = page.getByRole("region", { name: "Watchlist table" })
    .getByRole("button", { name: "Select IWM" });
  async function openPreview() {
    await page.keyboard.press("Tab");
    await iwm.scrollIntoViewIfNeeded();
    await iwm.focus();
    await expect(preview).toBeVisible();
    await iwm.press("ArrowDown");
  }
  await openPreview();
  await expect(preview.getByText("Volume", { exact: true })).toBeVisible();

  await preview.getByRole("link", { name: "Why moving" }).press("Enter");
  await expect(page).toHaveURL(/\/news\?q=/, { timeout: 15_000 });
  await expect(
    page.getByRole("heading", { name: "Material News" }),
  ).toBeVisible();

  await page.goto("/dashboard?state=fresh");
  await page.getByRole("link", { name: "Open Positions" }).click();
  await expect(page).toHaveURL(/\/positions/);

  await page.goto("/dashboard?state=fresh");
  await openPreview();
  await preview.getByRole("link", { name: "Coverage" }).press("Enter");
  await expect(page).toHaveURL(/\/watchlists\?ticker=IWM/, { timeout: 15_000 });
});

test("degraded fixture states stay honest and do not overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await demoLogin(page, "member");

  await page.goto("/dashboard?state=stale");
  await expect(page.getByText(/Deterministic stale preview/)).toBeVisible();
  await expectNoPageHorizontalOverflow(page);
  await page.screenshot({
    path: path.join(outputDir, "desktop-1280-stale.png"),
    fullPage: true,
  });

  await page.goto("/dashboard?state=empty");
  await expect(page.getByText(/Deterministic empty preview/)).toBeVisible();
  const rankings = page.getByRole("region", { name: "Daily gainers and losers" });
  await expect(rankings.getByText("No gainers among priced symbols.")).toBeVisible();
  await expect(rankings.getByText("No losers among priced symbols.")).toBeVisible();
  await expect(page.getByRole("region", { name: "Watchlist table" }).getByText(/No symbols in this coverage preview/)).toBeVisible();
  await expectNoPageHorizontalOverflow(page);

  await page.goto("/dashboard?state=provider-error");
  await expect(
    page.getByText(/Deterministic provider-error preview/),
  ).toBeVisible();
  await expectNoPageHorizontalOverflow(page);
  await page.screenshot({
    path: path.join(outputDir, "desktop-1280-provider-error.png"),
    fullPage: true,
  });
});

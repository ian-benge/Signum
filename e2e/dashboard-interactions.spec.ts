import { expect, test } from "@playwright/test";
import { demoLogin, expectNoPageHorizontalOverflow } from "./helpers";

test("all dashboard sections are reachable at phone and desktop widths", async ({
  page,
}) => {
  await demoLogin(page, "member");
  const nav = page.getByRole("navigation", { name: "Overview sections" });
  await expect(nav.getByRole("link")).toHaveCount(11);
  const targets = await nav
    .getByRole("link")
    .evaluateAll((links) => links.map((a) => a.getAttribute("href")!));
  expect(new Set(targets).size).toBe(targets.length);
  for (const target of targets)
    await expect(page.locator(target)).toHaveCount(1);
  for (const width of [320, 375, 768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoPageHorizontalOverflow(page);
    await expect(
      nav.getByRole(width < 850 ? "combobox" : "link").first(),
    ).toBeVisible();
    expect(
      await nav.evaluate((n) => n.scrollWidth - n.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await nav.getByRole("combobox").selectOption("#material-news");
  await expect(page).toHaveURL(/#material-news$/);
  await expect(
    page.getByRole("heading", { name: "Material news" }),
  ).toBeInViewport();
});

test("coverage keeps tickers visible and missing quotes below priced rows in both directions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await demoLogin(page, "member");
  const table = page.getByRole("region", { name: "Watchlist table" });
  const price = table.getByRole("button", { name: "Price", exact: true });
  for (const order of ["descending", "ascending"]) {
    await price.click();
    await expect(
      table.getByRole("columnheader", { name: "Price" }),
    ).toHaveAttribute("aria-sort", order);
    const rows = table.locator("tbody tr");
    await expect(rows.first()).not.toContainText("No session print");
    await expect(rows.last()).toContainText("No session print");
  }
  const symbol = table.locator("tbody td").first();
  const left = (await symbol.boundingBox())!.x;
  await table.evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
  });
  expect(await table.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
  expect(Math.abs((await symbol.boundingBox())!.x - left)).toBeLessThanOrEqual(
    1,
  );
});

test("sector selection switches coverage and book badges follow the signed-in owner", async ({
  page,
}) => {
  await demoLogin(page, "admin");
  const coverage = page.getByRole("region", { name: "Watchlist table" });
  await expect(
    coverage.getByRole("button", { name: "Select IWM" }),
  ).not.toContainText("In book");
  const chips = page
    .locator("#sector-heatmap")
    .getByRole("button", { name: "Show Semiconductors in watchlist" })
    .first();
  await expect(chips).toBeVisible();
  await chips.click();
  await expect(page).toHaveURL(/sectorId=/);
  await expect(
    coverage.getByRole("button", { name: "Select NVDA" }),
  ).toContainText("In book");
  await expect(
    coverage.getByRole("button", { name: "Select AMD" }),
  ).toContainText("In book");
});

test("news, daily rankings, earnings and economic date controls work independently", async ({
  page,
}) => {
  await demoLogin(page, "admin");
  const news = page.locator("#material-news");
  const category = news.getByLabel("Filter by category");
  await expect(category).toHaveValue("news");
  await category.selectOption("sec");
  await expect(news.getByText(/NVIDIA 8-K/).first()).toBeVisible();
  await news.getByLabel("Sort headlines").selectOption("oldest");
  await category.selectOption("news");
  await expect(news.getByText(/NVIDIA 8-K/)).toHaveCount(0);
  const movers = page.locator("#daily-movers");
  await movers.getByRole("button", { name: "Nasdaq" }).click();
  const search = movers.getByRole("searchbox");
  await expect(search).toBeVisible({ timeout: 15000 });
  await search.fill("NVDA");
  await expect(
    movers.getByRole("button", { name: "Select NVDA" }),
  ).toBeVisible();
  await expect(movers.getByRole("button", { name: "Select AMD" })).toHaveCount(
    0,
  );
  await movers.getByRole("button", { name: "Heatmap" }).click();
  await expect(search).not.toBeVisible();
  const earnings = page.locator("#earnings-calendar");
  await expect(earnings.getByRole("searchbox")).toBeVisible();
  const beforeOpen = earnings.getByRole("button", { name: "BMO" });
  await beforeOpen.click();
  await expect(beforeOpen).toHaveAttribute("aria-pressed", "true");
  await earnings.getByRole("button", { name: "Collapse" }).click();
  await expect(earnings.getByRole("searchbox")).toHaveCount(0);
  await earnings.getByRole("button", { name: "Full calendar" }).click();
  const radar = page.locator("#catalyst-calendar");
  const date = radar.getByLabel("Jump to date");
  await date.fill("2027-04-12");
  await expect(
    radar.getByRole("button", { name: /2027-04-12,/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await radar.getByRole("button", { name: "Next week" }).click();
  await expect(date).toHaveValue("2027-04-18");
  await expect(category).toHaveValue("news");
  await expectNoPageHorizontalOverflow(page);
});

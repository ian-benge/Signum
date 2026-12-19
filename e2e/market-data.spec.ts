import { expect, test } from "@playwright/test";
import { demoLogin } from "./helpers";

test.describe("market data labels & admin authz", () => {
  test("member sees feed label on dashboard", async ({ page }) => {
    const modelRequests: string[] = [];
    page.on("request", (request) => {
      if (/\/api\/intel\/(session|move|ask)(?:\?|$)/.test(request.url())) modelRequests.push(request.url());
    });
    await demoLogin(page, "member");
    const pulseHeader = page.getByRole("region", { name: "Market Pulse" }).locator("header");
    await expect(pulseHeader.locator("time")).toBeVisible();
    await expect(pulseHeader).not.toContainText("· configured proxies");
    await pulseHeader.getByRole("button", { name: "Signal methodology" }).click();
    await expect(pulseHeader.getByRole("dialog", { name: "Market Pulse signal methodology" })).toBeVisible();
    await page.keyboard.press("Escape");
    const dataTrust = page.getByRole("group", { name: "Data trust" });
    await expect(dataTrust).toContainText(
      /Mock|IEX|Real-time|Unavailable|Delayed/i,
    );
    await expect(dataTrust.locator("time")).toBeVisible();
    await expect(page.getByText("Provider health", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Next scheduled brief", { exact: true })).toHaveCount(0);
    const attention = page.getByRole("region", { name: "Attention" });
    await expect(attention).toBeVisible();
    await expect(attention).not.toContainText(/Sector vs SPY|Watchlist RVOL/i);
    await expect(page.getByText("Generate Brief", { exact: true })).toHaveCount(0);
    const holdingsNews = page.locator("#desk-intelligence");
    await expect(holdingsNews.getByText(/Demo ·/)).toBeVisible();
    await expect(holdingsNews.getByRole("heading", { name: "Holding catalysts" })).toBeVisible();
    await expect(holdingsNews.getByRole("button", { name: "Research moves" })).toHaveCount(0);
    expect(modelRequests).toEqual([]);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dataTrust).toBeVisible();
    await expect(attention).toBeVisible();
    await expect(holdingsNews.getByRole("heading", { name: "Desk intelligence" })).toBeVisible();
  });

  test("desk intelligence shows dated news for the demo admin's holdings", async ({ page }) => {
    await demoLogin(page, "admin");
    const holdingsNews = page.locator("#desk-intelligence");
    await expect(holdingsNews.getByRole("link", { name: /NVIDIA/ }).first()).toBeVisible();
    await expect(holdingsNews.locator("time").first()).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);
    await expect(holdingsNews.getByText(/Synthetic company filing/)).toBeVisible();
    await expect(holdingsNews.getByRole("heading", { name: /NVDA/ })).toBeVisible();
    await expect(holdingsNews.getByText("Feed only").first()).toBeVisible();
    await expect(holdingsNews.getByText(/\/10$/)).toHaveCount(0);

    const account = page.getByRole("region", { name: "Book impact by account" }).locator("details").first();
    const summary = account.locator("summary");
    const openLots = Number((await summary.innerText()).match(/(\d+) open/)?.[1]);
    expect(openLots).toBeGreaterThan(0);
    await summary.click();
    await expect(account.getByRole("button")).toHaveCount(openLots);
  });

  test("admin sees licensing warning/status on market data tab", async ({
    page,
  }) => {
    await demoLogin(page, "admin");
    await page.goto("/admin?tab=market-data");
    await expect(
      page.getByRole("heading", {
        name: "Data Operations",
        exact: true,
      }),
    ).toBeVisible();
    const refreshStatus = page.getByRole("button", {
      name: "Refresh status",
    });
    await expect(refreshStatus).toBeVisible();
    const statusResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/admin/market-data" &&
        response.request().method() === "GET",
    );
    await refreshStatus.click();
    expect((await statusResponse).status()).toBe(200);
    await expect(page.getByTestId("admin-feed-label")).toContainText(
      /Mock|IEX|Unavailable|Delayed/i,
    );
    await expect(page.getByTestId("admin-license-warning")).toBeVisible();
    await expect(page.getByTestId("admin-license-warning")).toContainText(
      /Licensing|license|acknowledgement/i,
    );
  });

  test("member is blocked from admin market-data POST", async ({ page }) => {
    await demoLogin(page, "member");
    const res = await page.request.post("/api/admin/market-data");
    expect(res.status()).toBe(403);
  });
});

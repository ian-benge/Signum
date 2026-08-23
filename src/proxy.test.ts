import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/demo", () => ({
  DEMO_ROLE_COOKIE: "demo_role",
  isDemoAuthEnabled: () => true,
  parseDemoRole: () => null,
}));

vi.mock("@/lib/supabase/middleware", () => ({
  updateSession: vi.fn(),
}));

import { proxy } from "./proxy";

describe("proxy login redirects", () => {
  it("preserves an authenticated page path and query as the next destination", async () => {
    const response = await proxy(
      new NextRequest(
        "https://ib-market-data.test/scanner?ticker=NVDA&preset=x",
      ),
    );

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe(
      "/scanner?ticker=NVDA&preset=x",
    );
  });
});

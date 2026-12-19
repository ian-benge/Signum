import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/lib/env";
import { proxy } from "@/proxy";
import { liveRead, localLiveEnabled } from "./live-data";
import { liveSnapshot } from "./live-snapshot";

const { session, jar } = vi.hoisted(() => ({
  session: vi.fn(),
  jar: [{ name: "sb-example-auth-token", value: "test-session" }],
}));
vi.mock("@/lib/supabase/middleware", () => ({ updateSession: session }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => jar }),
}));

const browserRequest = (path: string, method = "GET") =>
  new NextRequest("http://localhost:3001" + path, {
    method,
    headers: {
      cookie:
        "demo_role=admin; sb-unrelated-auth-token=private; sb-example-auth-token.0=a; sb-example-auth-token.1=b",
      authorization: "unrelated",
    },
  });

describe("local live data", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SIGNUM_LOCAL_LIVE", "1");
    vi.stubEnv("DEMO_MODE", "false");
    vi.stubEnv("ALLOW_MOCK_PROVIDERS", "false");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3001");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-example");
    resetEnvCache();
    const response = NextResponse.next();
    response.cookies.set("sb-example-auth-token", "refreshed");
    session.mockResolvedValue({ user: { id: "local" }, response });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { feedCoverage: "iex" },
          {
            headers: {
              "Server-Timing": "dashboard;dur=123",
              "Set-Cookie": "other=wrong",
            },
          },
        ),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    resetEnvCache();
  });

  it.each([
    ["NODE_ENV", "production"],
    ["SIGNUM_LOCAL_LIVE", "0"],
    ["NEXT_PUBLIC_APP_URL", "https://example.com"],
    ["ALLOW_MOCK_PROVIDERS", "true"],
    ["DEMO_MODE", "true"],
  ])("disables the relay with %s=%s", (key, value) => {
    vi.stubEnv(key, value);
    expect(localLiveEnabled()).toBe(false);
  });

  it("gets the initial view from the hosted dashboard with the user's selection", async () => {
    const snapshot = await liveSnapshot("/api/dashboard", {
      listId: "a&b",
      sectorId: null,
    });
    expect(snapshot).toEqual({ feedCoverage: "iex" });
    expect(fetch).toHaveBeenCalledWith(
      new URL("https://ibmarketdata.vercel.app/api/dashboard?listId=a%26b"),
      expect.objectContaining({
        headers: new Headers({
          cookie: "sb-example-auth-token=test-session",
          accept: "application/json",
        }),
      }),
    );
  });

  it("forwards only the project session, keeping timing and local session refresh", async () => {
    const response = await proxy(browserRequest("/api/dashboard?live=1"));
    expect(fetch).toHaveBeenCalledWith(
      new URL("https://ibmarketdata.vercel.app/api/dashboard?live=1"),
      expect.objectContaining({
        headers: new Headers({
          cookie: "sb-example-auth-token.0=a; sb-example-auth-token.1=b",
          accept: "application/json",
        }),
        cache: "no-store",
        redirect: "error",
      }),
    );
    expect(response.headers.get("server-timing")).toBe("dashboard;dur=123");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.cookies.get("sb-example-auth-token")?.value).toBe(
      "refreshed",
    );
    expect(response.cookies.has("other")).toBe(false);
    expect(await response.json()).toEqual({ feedCoverage: "iex" });
  });

  it("does not relay anonymous requests, mutations or arbitrary URLs", async () => {
    session.mockResolvedValueOnce({
      user: null,
      response: NextResponse.next(),
    });
    expect((await proxy(browserRequest("/api/market/bars"))).status).toBe(401);
    expect(
      (await proxy(browserRequest("/api/positions/account", "PUT"))).status,
    ).toBe(403);
    await expect(
      liveRead("//example.com", new URLSearchParams(), jar),
    ).rejects.toThrow();
    await expect(
      liveRead("/api/dashboard", new URLSearchParams(), []),
    ).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("handles position writes and position reads with local book state", async () => {
    const id = "a0000000-0000-4000-8000-000000000001";
    for (const [method, path] of [
      ["POST", "/api/positions"],
      ["DELETE", `/api/positions/books/${id}`],
      ["DELETE", `/api/positions/books/${id}/brokerage-account`],
      ["PATCH", `/api/positions/${id}`],
      ["POST", `/api/positions/${id}/close`],
      ["GET", "/api/positions?book=day-trading"],
      ["GET", "/api/dashboard?view=book"],
    ]) {
      const response = await proxy(browserRequest(path, method));
      expect(response.headers.get("x-middleware-next")).toBe("1");
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["", "/brokerage-account"])("protects local book deletion%s", async (suffix) => {
    const path = "/api/positions/books/a0000000-0000-4000-8000-000000000001" + suffix;
    session.mockResolvedValueOnce({ user: null, response: NextResponse.next() });
    expect((await proxy(browserRequest(path, "DELETE"))).status).toBe(401);
    const external = new NextRequest("http://localhost:3001" + path, {
      method: "DELETE",
      headers: { origin: "http://localhost:3000" },
    });
    expect((await proxy(external)).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("relays disconnect, relink and post-connection sync to the hosted brokerage service", async () => {
    const id = "a0000000-0000-4000-8000-000000000001";
    const unlink = `/api/brokerage/connections/${id}?book=day-trading`;
    const confirm = await proxy(browserRequest(unlink, "DELETE"));
    expect(confirm.status).toBe(200);
    const body = JSON.stringify({ broker: "SCHWAB" });
    const connect = new NextRequest(
      "http://localhost:3001/api/brokerage/connect",
      {
        method: "POST",
        headers: {
          cookie: "sb-example-auth-token=test-session",
          origin: "http://localhost:3001",
        },
        body,
      },
    );
    await proxy(connect);
    await proxy(browserRequest("/api/brokerage/sync?book=day-trading", "POST"));
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls.map(([url, opts]) => [String(url), opts?.method])).toEqual([
      ["https://ibmarketdata.vercel.app" + unlink, "DELETE"],
      ["https://ibmarketdata.vercel.app/api/brokerage/connect", "POST"],
      [
        "https://ibmarketdata.vercel.app/api/brokerage/sync?book=day-trading",
        "POST",
      ],
    ]);
    expect(calls[1]?.[1]).toMatchObject({
      body,
      cache: "no-store",
      redirect: "error",
    });
    const headers = new Headers(calls[1]?.[1]?.headers);
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("cookie")).toBe("sb-example-auth-token=test-session");
    expect(headers.has("origin")).toBe(false);
  });

  it("does not forward brokerage writes from outside the app or to unmanaged endpoints", async () => {
    const connect = new NextRequest(
      "http://localhost:3001/api/brokerage/connect",
      {
        method: "POST",
        headers: {
          cookie: "sb-example-auth-token=test-session",
          origin: "http://localhost:3000",
        },
      },
    );
    expect((await proxy(connect)).status).toBe(403);
    expect(
      (await proxy(browserRequest("/api/brokerage/webhook", "POST"))).status,
    ).toBe(403);
    expect(
      (
        await proxy(
          browserRequest("/api/brokerage/connections/made-up", "DELETE"),
        )
      ).status,
    ).toBe(403);
    session.mockResolvedValueOnce({
      user: null,
      response: NextResponse.next(),
    });
    expect(
      (await proxy(browserRequest("/api/brokerage/connect", "POST"))).status,
    ).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves hosted denials and does not fall back to fixtures on failure", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ error: "Forbidden" }, { status: 403 }),
    );
    expect((await proxy(browserRequest("/api/scanner"))).status).toBe(403);
    vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
    expect((await proxy(browserRequest("/api/market/bars"))).status).toBe(502);
  });
});

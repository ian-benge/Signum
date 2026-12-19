import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { envSchema } from "@/lib/env";
import { createMarketDataRouter, type MarketDataRouter } from "@/lib/market-data/router";
import { getUsageStore, resetUsageStore } from "@/lib/market-data/usage";
import { createMarketSource, sourceAccount } from "./market-source";

const closed = "2026-12-18T21:00:00.000Z";
const regular = "2026-12-18T16:00:00.000Z";
const env = envSchema.parse({ NODE_ENV: "test" });
const alpaca = {
  ...env,
  ALPACA_DATA_KEY_ID: "fixture",
  ALPACA_DATA_SECRET_KEY: "fixture",
};
const massive = {
  ...env,
  MARKET_DATA_PRIMARY: "massive" as const,
  MASSIVE_API_KEY: "fixture",
};
const finnhub = {
  ...env,
  MARKET_DATA_PRIMARY: "finnhub" as const,
  FINNHUB_API_KEY: "fixture",
};
const dayBar = {
  o: 99,
  h: 103,
  l: 98,
  c: 102,
  v: 1000,
  t: Date.parse("2026-12-17T05:00:00Z"),
};

function stubBars() {
  return vi.fn<MarketDataRouter["fetchBars"]>().mockResolvedValue({
    providerName: "alpaca",
    feedCoverage: "iex",
    latencyClass: "realtime",
    licenseScopeId: "alpaca:single_user_development",
    permittedSurfaces: ["server_calculations"],
    retrievalTimestamp: regular,
    bars: [],
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(closed) });
  vi.stubGlobal("fetch", vi.fn<typeof fetch>());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetUsageStore();
});

describe("market bar acquisition", () => {
  it("requests matched windows and timestamps receipt only after each response", async () => {
    const fetchBars = stubBars();
    const received = "2026-12-18T16:00:01.200Z";
    const now = vi.fn(() => new Date(received)).mockReturnValueOnce(new Date(regular));
    const reads = await createMarketSource(env, { fetchBars }, now)("JPM");
    const common = {
      surface: "server_calculations",
      adjusted: true,
      regularOnly: true,
      end: regular,
    };
    expect(fetchBars.mock.calls.map(([request]) => request)).toEqual(
      ["JPM", "SPY"].flatMap((symbol) => [
        {
          ...common,
          symbol,
          interval: "1d",
          start: "2026-10-14T16:00:00.000Z",
          limit: 100,
        },
        {
          ...common,
          symbol,
          interval: "5m",
          start: "2026-12-18T14:30:00.000Z",
          limit: 1_440,
        },
      ]),
    );
    expect(reads).toHaveLength(4);
    for (const read of reads) {
      expect(read).toMatchObject({
        requestedAt: regular,
        receivedAt: received,
        adjustment: "split",
        batch: { retrievalTimestamp: regular, bars: [] },
      });
    }
    expect(getUsageStore().getSnapshot("alpaca").windows.minute.requests).toBe(4);
  });

  it.each([
    ["2026-12-18T14:29:59Z", false],
    ["2026-12-18T14:30:00Z", true],
    [closed, false],
    ["2026-07-02T13:30:00Z", true],
    ["2026-11-26T17:00:00Z", false],
    ["2026-11-27T17:59:59Z", true],
    ["2026-11-27T18:00:00Z", false],
    ["2026-11-28T17:00:00Z", false],
  ])("deduplicates SPY and honors the regular session at %s", async (instant, intraday) => {
    const fetchBars = stubBars();
    const reads = await createMarketSource(env, { fetchBars }, () => new Date(instant))("SPY");
    expect(reads.map((read) => read.interval)).toEqual(intraday ? ["1d", "5m"] : ["1d"]);
    expect(fetchBars).toHaveBeenCalledTimes(reads.length);
  });

  it("blocks invalid symbols before any I/O", async () => {
    const fetchBars = stubBars();
    const read = createMarketSource(env, { fetchBars });
    for (const symbol of ["", "ABCDEFGHI", "AAPL,SPY", "../AAPL", "spy", "SPY "]) {
      await expect(read(symbol)).rejects.toThrow("Invalid market symbol");
    }
    expect(fetchBars).not.toHaveBeenCalled();
  });

  it("returns explicit gaps without transport for absent, forbidden or unavailable sources", async () => {
    for (const settings of [
      env,
      { ...alpaca, NODE_ENV: "production" as const },
      { ...alpaca, DEMO_MODE: true },
      {
        ...massive,
        MARKET_DATA_PRIMARY: "mock" as const,
        MARKET_DATA_FALLBACK: "massive" as const,
      },
      {
        ...alpaca,
        ALPACA_DATA_BASE_URL: "https://data.alpaca.markets.invalid",
      },
      { ...alpaca, ALPACA_DATA_BASE_URL: "http://data.alpaca.markets" },
      { ...massive, MASSIVE_API_BASE_URL: "https://api.massive.com/path" },
      {
        ...alpaca,
        MARKET_DATA_FALLBACK: "massive" as const,
        MASSIVE_API_BASE_URL: "https://invalid",
      },
    ]) {
      const reads = await createMarketSource(settings)("AAPL");
      expect(reads.map((read) => read.failure)).toEqual(["unavailable", "unavailable"]);
    }
    expect(await createMarketSource(alpaca, null)("SPY")).toMatchObject([{ batch: null }]);
    getUsageStore().record({ providerKey: "alpaca", requests: 200 });
    expect(await createMarketSource(alpaca)("SPY")).toMatchObject([{ failure: "unavailable" }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps successful series without substituting a stale quote when bar retrieval fails", async () => {
    const fetchBars = stubBars().mockRejectedValueOnce(new Error("sensitive transport details"));
    const router = {
      fetchBars,
      fetchQuotes: vi.fn().mockResolvedValue({
        quotes: [{ ticker: "AAPL", latencyClass: "stale", last: 123 }],
      }),
    };
    const source = createMarketSource(env, router);
    const [first, second] = await Promise.all([source("AAPL"), source("XOM")]);
    expect(first).toMatchObject([
      {
        symbol: "AAPL",
        batch: null,
        failure: "provider_error",
        adjustment: "unknown",
      },
      { symbol: "SPY", batch: { providerName: "alpaca" } },
    ]);
    expect(second.map((read) => read.symbol)).toEqual(["XOM", "SPY"]);
    expect(second.every((read) => read.batch)).toBe(true);
    expect(router.fetchQuotes).not.toHaveBeenCalled();
    expect(JSON.stringify(first)).not.toContain("sensitive");
  });

  it("bounds a hung transport and aborts the underlying HTTP request", async () => {
    vi.mocked(fetch).mockImplementation(() => new Promise(() => {}));
    const pending = createMarketSource(finnhub)("SPY");
    const signal = vi.mocked(fetch).mock.calls[0]![1]!.signal!;
    expect(signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toMatchObject([{ batch: null, failure: "timeout" }]);
    expect(signal.aborted).toBe(true);
    expect(getUsageStore().getSnapshot("finnhub").windows.minute).toMatchObject({
      requests: 1,
      errors: 1,
    });
  });
});

describe("Signum market router with stubbed HTTP", () => {
  it.each([
    [regular, "2026-12-17"],
    ["2026-12-19T01:14:59.999Z", "2026-12-17"],
    ["2026-12-19T01:15:00.000Z", "2026-12-18"],
    ["2026-12-21T15:00:00.000Z", "2026-12-18"],
    ["2026-11-27T22:00:00.000Z", "2026-11-25"],
    ["2026-07-03T00:14:59.999Z", "2026-07-01"],
    ["2026-07-03T00:15:00.000Z", "2026-07-02"],
    ["2026-07-06T14:00:00.000Z", "2026-07-02"],
  ])("requests only released Massive EOD bars at %s", async (instant, through) => {
    vi.setSystemTime(new Date(instant));
    vi.mocked(fetch).mockImplementation(async (input) => {
      const path = new URL(String(input)).pathname;
      const ticker = path.split("/")[4];
      return Response.json({ ticker, adjusted: true, results: [dayBar] });
    });
    const reads = await createMarketSource(massive)("NVDA");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(reads.map((r) => r.symbol)).toEqual(["NVDA", "SPY"]);
    for (const [i, read] of reads.entries()) {
      expect(new URL(String(vi.mocked(fetch).mock.calls[i][0])).pathname).toMatch(
        new RegExp("/" + read.symbol + "/range/1/day/[^/]+/" + through + "$"),
      );
      expect(read).toMatchObject({
        interval: "1d",
        requestedAt: instant,
        batch: {
          feedCoverage: "eod",
          latencyClass: "eod",
          bars: [{ feedCoverage: "eod", latencyClass: "eod" }],
        },
      });
      expect(Object.isFrozen(read.batch?.bars[0])).toBe(true);
    }
  });

  it("caps concurrent Massive attempts at the Basic rate without changing dashboard limits", async () => {
    getUsageStore().record({ providerKey: "massive", requests: 4 });
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ ticker: "NVDA", adjusted: true, results: [] }),
    );
    const [, benchmark] = await createMarketSource(massive)("NVDA");
    expect(benchmark.failure).toBe("unavailable");
    expect(fetch).toHaveBeenCalledOnce();
    expect(getUsageStore().getSnapshot("massive").limits.requestsPerMinute).toBe(60);
  });

  it.each(["real router", "injected reader"])(
    "reserves the last slot across concurrent reads using the %s",
    async (kind) => {
      vi.setSystemTime(new Date(regular));
      getUsageStore().record({ providerKey: "alpaca", requests: 199 });
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ symbol: "AAPL", bars: [] }));
      const fetchBars = stubBars();
      const reader = kind === "injected reader" ? { fetchBars } : undefined;
      const [first, second] = await Promise.all([
        createMarketSource(alpaca, reader)("AAPL"),
        createMarketSource(alpaca, reader)("JPM"),
      ]);
      expect(reader ? fetchBars : fetch).toHaveBeenCalledOnce();
      expect(first[0].batch?.providerName).toBe("alpaca");
      expect([...first.slice(1), ...second].every((read) => read.failure === "unavailable")).toBe(
        true,
      );
      expect(getUsageStore().getSnapshot("alpaca").windows.minute).toMatchObject({
        requests: 200,
        errors: 0,
      });
    },
  );

  it("charges every transport retry and counts normalized records only once", async () => {
    vi.mocked(fetch)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(
        Response.json({
          symbol: "SPY",
          bars: [{ ...dayBar, t: new Date(dayBar.t).toISOString() }],
        }),
      );
    const pending = createMarketSource(alpaca)("SPY");
    await vi.advanceTimersByTimeAsync(250);
    expect((await pending)[0].batch?.bars).toHaveLength(1);
    expect(getUsageStore().getSnapshot("alpaca").windows.minute).toMatchObject({
      requests: 2,
      errors: 1,
      records: 1,
    });
  });

  it("opens the provider circuit on consecutive failures even with preflight reservations", async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response("", { status: 403 }));
    const read = createMarketSource(alpaca);
    for (let i = 0; i < 5; i++) await read("SPY");
    expect(getUsageStore().getSnapshot("alpaca").circuit).toMatchObject({
      open: true,
      consecutiveFailures: 5,
    });
    expect(await read("SPY")).toMatchObject([{ failure: "unavailable" }]);
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it("does not leave a long provider backoff running after a rate limit", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response("", { status: 429, headers: { "Retry-After": "3600" } }),
    );
    const pending = createMarketSource(alpaca)("SPY");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await pending).toMatchObject([{ failure: "provider_error" }]);
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not dispatch a fallback request while its circuit is open", async () => {
    const settings = {
      ...alpaca,
      MARKET_DATA_FALLBACK: "massive" as const,
      MASSIVE_API_KEY: "fixture",
    };
    getUsageStore().record({ providerKey: "massive", requests: 60 });
    vi.mocked(fetch).mockResolvedValueOnce(new Response("", { status: 403 }));
    expect(await createMarketSource(settings)("SPY")).toMatchObject([
      { failure: "provider_error" },
    ]);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("keeps Alpaca feed provenance and sends only an adjusted, uncached data request", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        symbol: "SPY",
        bars: [{ ...dayBar, t: new Date(dayBar.t).toISOString() }],
      }),
    );
    const [read] = await createMarketSource(alpaca)("SPY");
    expect(sourceAccount(read)).toBeDefined();
    expect(sourceAccount({ ...read })).toBeUndefined();
    expect(Object.isFrozen(read.batch?.bars[0])).toBe(true);
    expect(Object.isFrozen(read.batch?.bars[0].permittedSurfaces)).toBe(true);
    expect(read).toMatchObject({
      adjustment: "split",
      batch: {
        providerName: "alpaca",
        feedCoverage: "iex",
        bars: [{ ticker: "SPY", close: 102 }],
      },
    });
    expect(fetch).toHaveBeenCalledOnce();
    const [input, init] = vi.mocked(fetch).mock.calls[0]!;
    const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe("https://data.alpaca.markets/v2/stocks/SPY/bars");
    expect(url.searchParams.get("adjustment")).toBe("split");
    expect(init).toMatchObject({
      method: "GET",
      cache: "no-store",
      redirect: "error",
    });
  });

  it.each(["denied", "wrong symbol", "absent"])(
    "uses and labels the fallback when the primary is %s",
    async (condition) => {
      const settings = {
        ...alpaca,
        ALPACA_DATA_KEY_ID: condition === "absent" ? undefined : "fixture",
        MARKET_DATA_FALLBACK: "massive" as const,
        MASSIVE_API_KEY: "fixture",
      };
      if (condition === "denied")
        vi.mocked(fetch).mockResolvedValueOnce(new Response("", { status: 403 }));
      if (condition === "wrong symbol")
        vi.mocked(fetch).mockResolvedValueOnce(Response.json({ symbol: "JPM", bars: [] }));
      vi.mocked(fetch).mockResolvedValueOnce(
        Response.json({ ticker: "SPY", adjusted: true, results: [dayBar] }),
      );
      const [read] = await createMarketSource(settings)("SPY");
      expect(read).toMatchObject({
        adjustment: "split",
        batch: {
          providerName: "massive",
          feedCoverage: "eod",
          latencyClass: "eod",
          usedFallback: true,
          bars: [{ ticker: "SPY", close: 102 }],
        },
      });
      const [input, init] = vi.mocked(fetch).mock.calls.at(-1)!;
      expect(new URL(String(input)).pathname.endsWith("/2026-12-17")).toBe(true);
      expect(new URL(String(input)).searchParams.get("adjusted")).toBe("true");
      expect(new URL(String(input)).searchParams.get("include_extended_hours")).toBe("false");
      expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
      const primaryCalls = condition === "absent" ? 0 : 1;
      expect(getUsageStore().getSnapshot("alpaca").windows.minute).toMatchObject({
        requests: primaryCalls,
        errors: primaryCalls,
        records: 0,
      });
      expect(getUsageStore().getSnapshot("massive").windows.minute).toMatchObject({
        requests: 1,
        errors: 0,
        records: 1,
      });
    },
  );

  it("leaves unconfirmed Massive adjustment unknown and preserves default extended-hours requests", async () => {
    vi.mocked(fetch).mockImplementation(async () =>
      Response.json({ ticker: "SPY", results: [dayBar] }),
    );
    expect(await createMarketSource(massive)("SPY")).toMatchObject([{ adjustment: "unknown" }]);
    await createMarketDataRouter(massive)!.fetchBars({
      symbol: "SPY",
      interval: "1d",
    });
    expect(
      vi
        .mocked(fetch)
        .mock.calls.map(([input]) =>
          new URL(String(input)).searchParams.get("include_extended_hours"),
        ),
    ).toEqual(["false", "true"]);
  });

  it.each([
    { ticker: "AAPL", results: [dayBar] },
    { ticker: "SPY", adjusted: false, results: [dayBar] },
    { ticker: "SPY", results: [{ ...dayBar, t: undefined }] },
    { ticker: "SPY", results: [{ ...dayBar, t: 0 }] },
  ])("rejects inconsistent Massive metadata or missing event time %#", async (payload) => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(payload));
    expect(await createMarketSource(massive)("SPY")).toMatchObject([
      { batch: null, adjustment: "unknown", failure: "provider_error" },
    ]);
  });

  it("preserves Finnhub's unknown price adjustment and request-specific rights", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ s: "ok", t: [dayBar.t / 1000], c: [102] }),
    );
    const [read] = await createMarketSource(finnhub)("SPY");
    expect(read).toMatchObject({
      adjustment: "unknown",
      batch: {
        providerName: "finnhub",
        permittedSurfaces: ["server_calculations"],
        bars: [{ close: 102 }],
      },
    });
  });
});

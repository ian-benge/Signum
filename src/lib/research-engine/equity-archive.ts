import { createHash } from "node:crypto";
import { nyWallClock } from "../scanner/session";
import type { MarketBar, MarketSeries } from "./market";
import {
  archiveDataset as dataset,
  archiveLicense,
  archiveDigests as digests,
} from "../ai/reviewed-grants";
export { archiveLicense };

// Boris Marjanovic, Huge Stock Market Dataset v3. The publisher identifies the
// price series as split and dividend adjusted. Do not reuse this decision for
// other uploads, Kaggle datasets, account feeds or arbitrary user files.
const versions = new WeakMap<MarketBar, string>();
export function archiveVersion(bar: MarketBar) {
  return versions.get(bar);
}
export function isArchiveSymbol(symbol: string): symbol is keyof typeof digests {
  return Object.hasOwn(digests, symbol);
}

// This fixed window is after Labor Day and before Thanksgiving. Every
// weekday was a full session. Check each date, including the DST change.
function sampleDates() {
  const dates: string[] = [];
  for (let t = Date.parse("2017-09-13"); t <= Date.parse("2017-11-10"); t += 86400000) {
    const day = new Date(t);
    if (![0, 6].includes(day.getUTCDay())) dates.push(day.toISOString().slice(0, 10));
  }
  return dates;
}

// Parsing alone never grants access. Only readArchiveSeries checks the digest
// and creates immutable source rows that the market capture can register.
export function parseArchiveWindow(csv: string) {
  const lines = csv.trim().split(/\r?\n/);
  if (lines[0] !== "Date,Open,High,Low,Close,Volume,OpenInt")
    throw new Error("Unrecognized equity archive schema");
  const dates = sampleDates();
  const tail = lines.slice(-dates.length);
  return dates.map((date, i) => {
    const fields = tail[i]?.split(",");
    if (
      fields?.length !== 7 ||
      fields[0] !== date ||
      !fields.slice(1, 6).every((s) => /^\d+(?:\.\d+)?$/.test(s))
    )
      throw new Error("Missing or invalid historical session");
    const [open, high, low, close, volume] = fields.slice(1, 6).map(Number);
    if (
      ![open, high, low, close].every(Number.isFinite) ||
      low <= 0 ||
      low > Math.min(open, close) ||
      high < Math.max(open, close) ||
      !Number.isSafeInteger(volume) ||
      volume < 0
    )
      throw new Error("Invalid historical OHLCV");
    const noon = new Date(date + "T17:00:00Z");
    return {
      open,
      high,
      low,
      close,
      volume,
      providerTimestamp: date,
      startAt: nyWallClock(noon, "0930").toISOString(),
      endAt: nyWallClock(noon, "1600").toISOString(),
    };
  });
}

async function download(symbol: keyof typeof digests, signal: AbortSignal) {
  const path = (symbol === "SPY" ? "ETFs" : "Stocks") + "%2F" + symbol.toLowerCase() + ".us.txt";
  const url = "https://api.kaggle.com/v1/datasets/download/" + dataset + "/" + path;
  const options = { signal, cache: "no-store", credentials: "omit" } as const;
  const first = await fetch(url, { ...options, redirect: "manual" });
  let response = first;
  if (first.status === 302) {
    await first.body?.cancel();
    const location = new URL(first.headers.get("location") ?? "");
    if (
      location.origin !== "https://storage.googleapis.com" ||
      location.username ||
      location.password
    )
      throw new Error("Unexpected archive redirect");
    response = await fetch(location, { ...options, redirect: "error" });
  }
  if (response.status !== 200 || !response.body) throw new Error("Archive unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1_000_000) {
      await reader.cancel();
      throw new Error("Archive size exceeded");
    }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  if (createHash("sha256").update(bytes).digest("hex") !== digests[symbol])
    throw new Error("Archive version or content changed");
  return bytes.toString("utf8");
}

export async function readArchiveSeries(
  symbol: string,
  signal: AbortSignal,
): Promise<MarketSeries> {
  if (!isArchiveSymbol(symbol)) throw new Error("Unreviewed archive symbol");
  const requestedAt = new Date().toISOString();
  const body = await download(symbol, signal);
  const receivedAt = new Date().toISOString();
  const daily = parseArchiveWindow(body).map((row): MarketBar => {
    if (row.endAt > requestedAt || requestedAt > receivedAt)
      throw new Error("Invalid capture clock");
    return Object.freeze({
      ...row,
      id: "bar-" + digests[symbol].slice(0, 20) + "-" + row.providerTimestamp,
      symbol,
      instrumentId: "kaggle:" + symbol,
      provider: "kaggle",
      feed: "eod",
      latency: "eod",
      interval: "1d",
      adjustment: "split_dividend",
      currency: "USD",
      requestedAt,
      receivedAt,
      publishedAt: null,
      usedFallback: false,
      acknowledged: true,
      licenseScopeId: archiveLicense.reference,
      permittedSurfaces: Object.freeze(["server_calculations", "personal_research_input"] as const),
      aiAllowed: true,
    });
  });
  for (const bar of daily) versions.set(bar, digests[symbol]);
  return Object.freeze({ daily: Object.freeze(daily), intraday: Object.freeze([]) });
}

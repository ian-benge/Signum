import { toCanonicalSymbol } from "@/lib/market-data/earnings/symbols";
import { fetchWithSizeLimit } from "@/lib/providers/rss/ssrf";

const DIRECTORY_URL =
  "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt";

export function parseNasdaqDirectory(directory: string): Map<string, string> {
  const [header, ...rows] = directory.trim().split(/\r?\n/);
  const fields = header.split("|");
  const symbolIndex = fields.indexOf("Symbol");
  const testIndex = fields.indexOf("Test Issue");
  const etfIndex = fields.indexOf("ETF");
  const nameIndex = fields.indexOf("Security Name");
  if (symbolIndex < 0 || testIndex < 0 || etfIndex < 0) {
    throw new Error("Invalid Nasdaq listing directory");
  }
  const symbols = new Map<string, string>();
  for (const row of rows) {
    const columns = row.split("|");
    if (columns[testIndex] !== "N" || columns[etfIndex] !== "N") continue;
    const symbol = toCanonicalSymbol(columns[symbolIndex]);
    if (symbol) symbols.set(symbol, columns[nameIndex]?.trim() || symbol);
  }
  if (!symbols.size) throw new Error("Empty Nasdaq listing directory");
  return symbols;
}

export function parseNasdaqListings(directory: string): Set<string> {
  return new Set(parseNasdaqDirectory(directory).keys());
}

export async function getNasdaqDirectory(): Promise<Map<string, string>> {
  const response = await fetchWithSizeLimit(DIRECTORY_URL, {
    signal: AbortSignal.timeout(5000),
    fetchImpl: (url, init) =>
      fetch(url, { ...init, next: { revalidate: 3600 } }),
  });
  if (!response.ok) throw new Error("Nasdaq listing directory unavailable");
  return parseNasdaqDirectory(await response.text());
}

export async function getNasdaqListings(): Promise<Set<string>> {
  return new Set((await getNasdaqDirectory()).keys());
}

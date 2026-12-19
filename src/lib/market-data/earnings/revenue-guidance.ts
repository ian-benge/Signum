import { getEnv } from "@/lib/env";
import { createEdgarUserAgent } from "@/lib/providers/edgar/corporate";
import { fetchWithSizeLimit } from "@/lib/providers/rss/ssrf";
import { parseIsoDateOnly } from "./window";

export type RevenueGuidance = {
  issued: string;
  period: string;
  low: number;
  high: number;
  source: string;
};

function textOnly(html: string) {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&plusmn;/gi, "±")
    .replace(/&(?:ndash|mdash);/gi, "–")
    .replace(/\s+/g, " ")
    .trim();
}

function dollars(n: string, unit: string) {
  return Number(n.replaceAll(",", "")) * (/billion/i.test(unit) ? 1e9 : 1e6);
}

// Restrict extraction to explicit quarterly outlook statements for total revenue.
// Never use a prior year's comparison, a segment forecast or analyst consensus.
export function parseRevenueGuidance(
  html: string,
  issued: string,
  source: string,
): RevenueGuidance | null {
  const text = textOnly(html);
  const periods = text.matchAll(
    /\b(?:for (?:the )?|guidance (?:for )?(?:the )?)((?:first|second|third|fourth) quarter (?:of )?(?:fiscal (?:year )?)?20\d{2})\b/gi,
  );
  for (const m of periods) {
    const context = text.slice(
      m.index + m[0].length,
      m.index + m[0].length + 210,
    );
    const prefix = text.slice(Math.max(0, m.index - 65), m.index);
    const table = /guidance|outlook/i.test(prefix + m[0]);
    const statement = context.match(
      /^(?:,\s*[\w&.'’ -]{1,42}?\s+(?:expects|anticipates|forecasts)\s+(?:total |net )?revenues?|[^$.]{0,100}?\b(?:total |net )?revenues? (?:is|are) expected)\s*(?:to be |of |in the range of |approximately |between )*/i,
    );
    const header =
      table &&
      context.match(
        /^[^$.]{0,105}?(?:outlook|:)\s*(?:total |net )?revenues? \s*/i,
      );
    const lead = statement || header;
    if (
      !lead ||
      /\b(?:segment|product|services|data center|gaming|client|automotive)\b/i.test(
        lead[0],
      )
    )
      continue;
    const raw = context.slice(lead[0].length);
    const numbers = raw.match(
      /^\$\s*([\d,.]+)\s*(billion|million)?\s*,?\s*(?:(plus or minus|±|\+\/-|to|and|–|-)\s*(\$?)\s*([\d,.]+)\s*(%|percent|million|billion))?/i,
    );
    if (!numbers) continue;
    const [, first, unit, operator, currency, second, tail] = numbers;
    const scale = unit ?? tail;
    if (!scale || !/^(million|billion)$/i.test(scale)) continue;
    const base = dollars(first, scale);
    let low = base,
      high = base;
    if (operator) {
      const margin = /^(?:plus or minus|±|\+\/-)$/i.test(operator);
      const percent = tail === "%" || /^percent$/i.test(tail);
      if (percent && (!margin || currency)) continue;
      const amount = percent
        ? (base * Number(second)) / 100
        : dollars(second, tail);
      low = margin ? base - amount : base;
      high = margin ? base + amount : amount;
    }
    if (!(low > 0 && high >= low && Number.isFinite(high))) continue;
    return {
      issued,
      period: m[1],
      low: Math.round(low),
      high: Math.round(high),
      source,
    };
  }
  return null;
}

let nextRequest = 0;
async function edgar(url: string, signal: AbortSignal) {
  const slot = Math.max(Date.now(), nextRequest);
  nextRequest = slot + 180;
  if (slot > Date.now())
    await new Promise((resolve) => setTimeout(resolve, slot - Date.now()));
  signal.throwIfAborted();
  const response = await fetchWithSizeLimit(url, {
    headers: { "user-agent": createEdgarUserAgent(getEnv()) },
    maxBytes: 5_000_000,
    signal,
    fetchImpl: (input, init) =>
      fetch(input, { ...init, next: { revalidate: 3600 } }),
  });
  if (!response.ok) throw new Error("EDGAR release unavailable");
  return response;
}

async function loadGuidance(cik: number) {
  const signal = AbortSignal.timeout(11500);
  const submission = await edgar(
    "https://data.sec.gov/submissions/CIK" +
      String(cik).padStart(10, "0") +
      ".json",
    signal,
  );
  const recent = (await submission.json()).filings.recent;
  const indices: number[] = [];
  for (let i = 0; i < recent.form.length && indices.length < 5; i++) {
    if (recent.form[i] === "8-K" && recent.items[i]?.includes("2.02"))
      indices.push(i);
  }
  const results = await Promise.allSettled(
    indices.map(async (i) => {
      const issued = parseIsoDateOnly(
        recent.reportDate[i] || recent.filingDate[i],
      );
      const accession = String(recent.accessionNumber[i]).replaceAll("-", "");
      const doc = String(recent.primaryDocument[i]);
      if (
        !issued ||
        !/^\d{18}$/.test(accession) ||
        !/^[\w.-]+\.html?$/i.test(doc)
      )
        return null;
      const root =
        "https://www.sec.gov/Archives/edgar/data/" +
        cik +
        "/" +
        accession +
        "/";
      const filing = await (await edgar(root + doc, signal)).text();
      const links = [
        ...filing.matchAll(
          /href=["']([\w.-]+\.html?)["'][^>]*>([\s\S]{0,350}?)<\/a>/gi,
        ),
      ];
      const exhibit =
        links.find((link) =>
          /99[._-]?0?1\b|press release|earnings release/i.test(
            textOnly(link[2]),
          ),
        ) ?? links.find((link) => /99[._-]?0?1|pressrelease/i.test(link[1]));
      if (!exhibit) return null;
      const source = root + exhibit[1];
      return parseRevenueGuidance(
        await (await edgar(source, signal)).text(),
        issued,
        source,
      );
    }),
  );
  return results.flatMap((result) =>
    result.status === "fulfilled" && result.value ? [result.value] : [],
  );
}

const cache = new Map<
  number,
  { until: number; promise: Promise<RevenueGuidance[]> }
>();
export function getRevenueGuidance(cik: number) {
  const cached = cache.get(cik);
  if (cached && cached.until > Date.now()) return cached.promise;
  if (cache.size >= 150) cache.delete(cache.keys().next().value!);
  const promise = loadGuidance(cik).catch((error) => {
    cache.delete(cik);
    throw error;
  });
  cache.set(cik, { until: Date.now() + 3600000, promise });
  return promise;
}

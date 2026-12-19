import { isDeepStrictEqual } from "node:util";
import { marketBars, MarketEvidenceSchema, marketMarks, type MarketBar } from "./market";
import { marketMeasurements } from "./market-quant";
import type { Research } from "./state";

type MarketState = Pick<Research, "symbol" | "cutoff" | "snapshot" | "quant" | "followUpFindings">;

// Rebuild from the immutable capture. Neither the proposed output nor the
// specialist's arithmetic, timestamps, methods or citations are authoritative.
export function verifyMarketQuant({
  symbol,
  cutoff,
  snapshot,
  quant,
  followUpFindings,
}: MarketState) {
  const { market, previousClose, latest } = snapshot;
  if (
    !market ||
    !MarketEvidenceSchema.safeParse(market).success ||
    market.symbol !== symbol ||
    market.cutoff !== cutoff ||
    snapshot.article ||
    followUpFindings.length
  )
    return null;
  const ids = new Set<string>();
  for (const bar of marketBars(market)) {
    if (
      bar.endAt > bar.requestedAt ||
      bar.requestedAt > bar.receivedAt ||
      bar.receivedAt > cutoff ||
      ids.has(bar.id)
    )
      return null;
    ids.add(bar.id);
  }
  const marks = marketMarks(market, market.issuer);
  const matches = (price: typeof latest, bar: MarketBar | null) =>
    bar === null
      ? price === null
      : price?.id === bar.id &&
        price.symbol === symbol &&
        price.price === bar.close &&
        price.observedAt === bar.endAt &&
        price.availableAt === bar.receivedAt;
  if (!matches(previousClose, marks.previous) || !matches(latest, marks.latest)) return null;
  const expected = marketMeasurements(market);
  if (!isDeepStrictEqual(quant.measurements, expected)) return null;
  for (const item of expected) {
    if (ids.has(item.id) || item.evidenceIds.some((id) => !ids.has(id))) return null;
    ids.add(item.id);
  }
  const anchor = expected.find((item) => item.kind === "return_pct");
  if (
    !isDeepStrictEqual(
      quant.observation,
      anchor ? { returnPct: anchor.value, evidenceIds: anchor.evidenceIds } : null,
    )
  )
    return null;
  return [...ids];
}

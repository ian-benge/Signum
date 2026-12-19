import type { Run, Snapshot } from "./state";

// Fictitious issuer, prices in USD, and a single synthetic article.
export const exampleRun: Run = { symbol: "QFLX", cutoff: "2026-12-18T14:35:00.000Z" };
export const exampleSnapshot = {
  previousClose: {
    id: "close-1",
    symbol: "QFLX",
    observedAt: "2026-12-17T21:00:00.000Z",
    availableAt: "2026-12-17T21:00:02.000Z",
    price: 100,
  },
  latest: {
    id: "price-1",
    symbol: "QFLX",
    observedAt: "2026-12-18T14:34:58.000Z",
    availableAt: "2026-12-18T14:35:00.000Z",
    price: 104,
  },
  article: {
    id: "news-1",
    symbol: "QFLX",
    publishedAt: "2026-12-18T14:30:00.000Z",
    availableAt: "2026-12-18T14:31:00.000Z",
    headline: "Quillflux Robotics wins a multiyear warehouse automation contract",
    event: "contract_award",
  },
} satisfies Snapshot;

// A separate index can contain a timely article that the initial snapshot omitted.
export const followUpArticle = {
  ...exampleSnapshot.article,
  id: "news-2",
  publishedAt: "2026-12-18T14:32:00.000Z",
  availableAt: exampleRun.cutoff,
  headline: "Quillflux Robotics announces a new distribution center contract",
};

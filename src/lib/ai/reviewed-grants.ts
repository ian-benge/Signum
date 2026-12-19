import type { ProcessingGrant, SourceRights } from "./evidence-policy";

// The publisher explicitly released this version under CC0. The reviewed
// identity here is the file content, not a user's subscription or API key.
export const archiveDataset =
  "borismarjanovic/price-volume-data-for-all-us-stocks-etfs";
export const archiveLicense = Object.freeze({
  source: "https://www.kaggle.com/datasets/" + archiveDataset + "/versions/3",
  license: "https://creativecommons.org/publicdomain/zero/1.0/",
  reference: "kaggle:borismarjanovic:v3:cc0",
});
export const archiveDigests = Object.freeze({
  NVDA: "54b212ec29b88a11f0c1465a973d7bd4b791e37cff749533fda691afbc8bf290",
  AAPL: "28ea6bff6cc5de7b7c9bde7ccf75544ce9e2ae66be32d9057d7cc32525f798e3",
  JPM: "5560eb649046379bed42d855660123496579dd0d5a618804f81c79d4ff3b6588",
  XOM: "3fc3b3ee53703293171999fab3c0e1a4089bffeef7c928e5c5be1f4848f651c1",
  SPY: "c678bccc09a3ee667e591d97e95498f2ac185c98408702cae738ba3320ebdeec",
});

export function permitsReviewedArchive(
  source: SourceRights,
  digest: string,
  request: Pick<
    ProcessingGrant,
    "use" | "application" | "destination" | "projection" | "retention"
  >,
) {
  return (
    source.provider === "kaggle" &&
    source.licenseScopeId === archiveLicense.reference &&
    source.feed === "eod" &&
    source.latency === "eod" &&
    source.interval === "1d" &&
    Object.hasOwn(archiveDigests, source.symbol) &&
    archiveDigests[source.symbol as keyof typeof archiveDigests] === digest &&
    request.application === "research_cli" &&
    request.use === "personal_inference" &&
    (request.destination === "openai_count" ||
      request.destination === "openai") &&
    request.projection === "research-historical-technical@v1" &&
    request.retention === "store_false_default_monitoring_private_output"
  );
}

// Add only reviewed provider terms bound to the actual source and processor
// credentials. Issue separate entries for counting and generation. An
// operator setting, subscription name or client request cannot add grants.
export function reviewedGrants(): readonly ProcessingGrant[] {
  return [];
}

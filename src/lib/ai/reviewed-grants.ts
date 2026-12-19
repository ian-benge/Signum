import type { ProcessingGrant, SourceRights } from "./evidence-policy";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline/promises";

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

export const massiveTechnicalProjection = "research-massive-eod-technical@v2";

export function credentialFingerprint(provider: string, key: string) {
  return createHash("sha256")
    .update(provider + "\0" + key)
    .digest("hex");
}

// Only descendants of the reviewed CLI invocation can see these grants.
// A detached async task must lose the grant when the invocation returns.
const reviews = new AsyncLocalStorage<{
  active: boolean;
  entries: readonly ProcessingGrant[];
}>();

function localDevelopment() {
  return (
    process.env.NODE_ENV === "development" &&
    !process.env.VERCEL &&
    !process.env.CI &&
    process.env.SIGNUM_RESEARCH_LIVE === "1"
  );
}

// Only these fixed local messages may cross the CLI error boundary.
export class PersonalReviewError extends Error {}

export async function withPersonalEodReview(
  issuer: "NVDA" | "AAPL",
  massiveKey: string,
  researchKey: string,
  run: () => Promise<void>,
) {
  if (
    !localDevelopment() ||
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    !["NVDA", "AAPL"].includes(issuer) ||
    !massiveKey.trim() ||
    !researchKey.startsWith("sk-proj-") ||
    reviews.getStore()
  ) {
    throw new PersonalReviewError(
      "Interactive local development review required.",
    );
  }
  const model = "gpt-6.3-astra";
  const response = await fetch("https://api.openai.com/v1/models/" + model, {
    headers: { Authorization: "Bearer " + researchKey },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  const project = response.headers.get("openai-project");
  if (
    !response.ok ||
    !project ||
    !/^proj_[a-zA-Z0-9_-]{6,}$/.test(project) ||
    (await response.json()).id !== model
  ) {
    throw new PersonalReviewError(
      "Cannot verify the research project. No inference was requested.",
    );
  }
  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const phrase = "AUTHORIZE " + issuer;
  try {
    const answer = await prompt.question(
      [
        "One private " +
          issuer +
          " vs SPY EOD run. Astra project ending " +
          project.slice(-5) +
          ".",
        "Confirm your Massive key is Stocks Basic Free Individual and you qualify as a nonprofessional.",
        "Confirm personal nonbusiness use only, no other recipients or additional EOD restrictions.",
        "Confirm feedback, evaluation/fine-tuning and API input/output sharing are off for this project.",
        "Allow OpenAI token counting and generation on selected indicators, with standard abuse monitoring.",
        "No response storage or cache writes. Estimated spend ceiling $1. Ctrl+C stops future calls.",
        "Type " +
          phrase +
          " to confirm all conditions and proceed, or Enter to cancel. ",
      ].join("\n"),
    );
    if (answer !== phrase || !localDevelopment())
      throw new PersonalReviewError(
        "Review cancelled. No inference was requested.",
      );
  } finally {
    prompt.close();
  }
  const now = Date.now();
  const review = {
    active: true,
    entries: (["openai_count", "openai"] as const).map(
      (destination): ProcessingGrant =>
        Object.freeze({
          reference: "personal-stocks-basic-eod-v2",
          accountFingerprint: credentialFingerprint("massive", massiveKey),
          processorFingerprint: credentialFingerprint("openai", researchKey),
          validFrom: new Date(now).toISOString(),
          expiresAt: new Date(now + 10 * 60_000).toISOString(),
          revoked: false,
          provider: "massive",
          licenseScopeId: "massive:single_user_development",
          feed: "eod",
          latency: "eod",
          interval: "1d",
          symbols: Object.freeze([issuer, "SPY"]),
          use: "personal_inference",
          application: "research_cli",
          destination,
          projection: massiveTechnicalProjection,
          retention: "store_false_default_monitoring_private_output",
        } as const),
    ),
  };
  Object.freeze(review.entries);
  try {
    await reviews.run(review, run);
  } finally {
    review.active = false;
  }
}

export function reviewedGrants(): readonly ProcessingGrant[] {
  const review = reviews.getStore();
  return localDevelopment() && review?.active ? review.entries : [];
}

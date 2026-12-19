/**
 * Optional read-only smoke in a staged production build. Sensitive variables
 * stay in Vercel. Never log credentials, account data, prices or raw errors.
 * Enable for one build with --build-env SIGNUM_VERIFY_LIVE=1.
 */
import { envSchema } from "../src/lib/env";
import { createAdminClient } from "../src/lib/supabase/admin";
import { createMarketDataRouter } from "../src/lib/market-data/router";
import { inferUsEquitySession } from "../src/lib/market-data/us-session";
import { assertSharedProductionAuthorized } from "../src/lib/market-data/licensing";

async function verify() {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error(
      "Invalid configuration keys:",
      parsed.error.issues.map((i) => i.path[0]),
    );
    return false;
  }
  const env = parsed.data;
  if (
    env.NODE_ENV !== "production" ||
    env.DEMO_MODE ||
    env.ALLOW_MOCK_PROVIDERS ||
    env.MARKET_DATA_PRIMARY === "mock" ||
    !env.CRON_SECRET ||
    !env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    !env.NEXT_PUBLIC_SUPABASE_URL ||
    !env.SUPABASE_SERVICE_ROLE_KEY ||
    !env.NEXT_PUBLIC_APP_URL.startsWith("https://")
  ) {
    console.error(
      "Live preflight: check production auth, HTTPS origin, cron and provider flags.",
    );
    return false;
  }

  const db = createAdminClient();
  const start = performance.now();
  const { error, count } = await db
    .from("team_memberships")
    .select("user_id", { count: "exact", head: true })
    .eq("is_active", true);
  const dbMs = Math.round(performance.now() - start);
  const { data: bucket } = await db.storage.getBucket(env.STORAGE_BUCKET);
  const membership = !error && (count ?? 0) > 0;
  const privateReports = bucket?.public === false;
  console.log(
    "Live preflight: active membership=%s, private reports=%s, DB=%dms",
    membership,
    privateReports,
    dbMs,
  );
  try {
    assertSharedProductionAuthorized(env);
    console.log(
      "Live preflight: shared configuration acknowledged; verify contract separately.",
    );
  } catch {
    console.warn(
      "Live preflight: shared market data is not authorized. Do not broaden access.",
    );
  }
  const router = createMarketDataRouter(env);
  if (!router) return false;
  const request = {
    symbols: ["SPY", "QQQ", "AAPL"],
    surface: "dashboard_display" as const,
  };
  const feedStart = performance.now();
  const batch = await router
    .fetchSnapshots(request)
    .catch(() => router.fetchQuotes(request));
  const elapsed = Math.round(performance.now() - feedStart);
  const rows = "snapshots" in batch ? batch.snapshots : batch.quotes;
  const prints = rows
    .filter((row) => row.last != null && Number.isFinite(row.last))
    .map((row) => Date.parse(row.providerTimestamp))
    .filter(Number.isFinite);
  const latest = prints.length
    ? new Date(Math.max(...prints)).toISOString()
    : "none";
  console.log(
    "Live preflight: session=%s, coverage=%s, valid=%d/3, latest=%s, checked=%s, request=%dms",
    inferUsEquitySession(),
    batch.feedCoverage,
    prints.length,
    latest,
    new Date().toISOString(),
    elapsed,
  );
  return (
    membership &&
    privateReports &&
    prints.length > 0 &&
    batch.latencyClass !== "mock" &&
    batch.latencyClass !== "unavailable"
  );
}

if (process.env.SIGNUM_VERIFY_LIVE === "1") {
  verify()
    .then((ok) => {
      if (!ok) process.exitCode = 1;
    })
    .catch(() => {
      console.error(
        "Live preflight failed. Check provider and Supabase health.",
      );
      process.exitCode = 1;
    });
}

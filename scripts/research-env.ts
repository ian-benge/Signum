import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { envSchema } from "../src/lib/env";

const file = ".env.development.local";

// Standalone Node scripts do not run Next's dotenv loader. Read only the
// research settings we need and leave process.env untouched.
function settingsReader(directory: string, env: NodeJS.ProcessEnv) {
  let local: ReturnType<typeof parseEnv> = {};
  try {
    local = parseEnv(readFileSync(resolve(directory, file), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return (name: string) => (env[name] ?? local[name])?.trim();
}

export function researchSettings(
  directory = process.cwd(),
  env = process.env,
  defaultSynthesis = "gpt-6-luna",
) {
  const read = settingsReader(directory, env);
  const key = read("OPENAI_RESEARCH_API_KEY");
  const isDedicated =
    key && key !== read("OPENAI_DESK_INTEL_API_KEY") && key !== read("OPENAI_HEATMAP_API_KEY");
  return {
    key: isDedicated ? key : undefined,
    catalystModel: read("OPENAI_RESEARCH_CATALYST_MODEL") ?? "gpt-6-luna",
    technicalModel: read("OPENAI_RESEARCH_TECHNICAL_MODEL") ?? "gpt-6.3-astra",
    synthesisModel: read("OPENAI_RESEARCH_SYNTHESIS_MODEL") ?? defaultSynthesis,
  };
}

// Restrict the standalone market adapter to data credentials and routing.
// A local file cannot change NODE_ENV, opt in to billing or enable tracing.
export function marketSettings(directory = process.cwd(), env = process.env) {
  const read = settingsReader(directory, env);
  return envSchema.parse({
    NODE_ENV: env.NODE_ENV,
    DEMO_MODE: read("DEMO_MODE"),
    MARKET_DATA_PRIMARY: read("MARKET_DATA_PRIMARY"),
    MARKET_DATA_FALLBACK: read("MARKET_DATA_FALLBACK"),
    MARKET_DATA_LICENSE_SCOPE: read("MARKET_DATA_LICENSE_SCOPE"),
    MARKET_DATA_LICENSE_ACKNOWLEDGED: read("MARKET_DATA_LICENSE_ACKNOWLEDGED"),
    MARKET_DATA_STALE_AFTER_SECONDS: read("MARKET_DATA_STALE_AFTER_SECONDS"),
    ALPACA_DATA_KEY_ID: read("ALPACA_DATA_KEY_ID"),
    ALPACA_DATA_SECRET_KEY: read("ALPACA_DATA_SECRET_KEY"),
    ALPACA_STOCK_FEED: read("ALPACA_STOCK_FEED"),
    ALPACA_DATA_BASE_URL: read("ALPACA_DATA_BASE_URL"),
    MASSIVE_API_KEY: read("MASSIVE_API_KEY"),
    MASSIVE_API_BASE_URL: read("MASSIVE_API_BASE_URL"),
    FINNHUB_API_KEY: read("FINNHUB_API_KEY"),
  });
}

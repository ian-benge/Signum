import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

const file = ".env.development.local";

// Standalone Node scripts do not run Next's dotenv loader. Read only the
// research settings we need and leave process.env untouched.
export function researchSettings(directory = process.cwd(), env = process.env) {
  let local: ReturnType<typeof parseEnv> = {};
  try {
    local = parseEnv(readFileSync(resolve(directory, file), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const read = (name: string) => (env[name] ?? local[name])?.trim();
  const key = read("OPENAI_RESEARCH_API_KEY");
  const isDedicated =
    key && key !== read("OPENAI_DESK_INTEL_API_KEY") && key !== read("OPENAI_HEATMAP_API_KEY");
  return {
    key: isDedicated ? key : undefined,
    catalystModel: read("OPENAI_RESEARCH_CATALYST_MODEL") ?? "gpt-6-luna",
    synthesisModel: read("OPENAI_RESEARCH_SYNTHESIS_MODEL") ?? "gpt-6-luna",
  };
}

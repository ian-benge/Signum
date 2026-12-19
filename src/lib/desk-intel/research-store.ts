import { createHash, randomUUID } from "node:crypto";
import {
  appendFile,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { canCreateAdminClient, createAdminClient } from "@/lib/supabase/admin";
import { recordUsage } from "./store";
import type { ArticleReview, MoveReview } from "./research";
import { ResearchError, type Usage } from "./research-provider";

type Review = ArticleReview | MoveReview;
type Claim = { finish: (review: Review | null) => Promise<void> };
export type ResearchStore = {
  read: (keys: string[]) => Promise<Map<string, Review>>;
  claim: (key: string) => Promise<Claim | null>;
  record: (usage: Usage) => Promise<void>;
};

const version = "desk-research-v2";
const leaseMs = 180_000;
function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
export function articleKey(url: string) {
  return "article-v2-" + hash(url);
}
export function moveKey(ticker: string, date: string) {
  // The original single-result reviews cannot represent independent peer sentiment.
  return "move-v3-" + hash(ticker + ":" + date);
}

function missing(error: unknown, code: string) {
  return (error as NodeJS.ErrnoException)?.code === code;
}

// Local live mode has no service credentials. Keep the cache outside source
// files and share it across dev server workers, reloads and signed-in users.
export function localResearchStore(
  firmId: string,
  root = join(process.cwd(), ".next", "cache", "desk-research"),
): ResearchStore {
  const dir = join(root, hash(firmId));
  const path = (key: string) => join(dir, hash(key) + ".json");
  const prepare = () => mkdir(dir, { recursive: true });
  async function load(key: string) {
    try {
      return JSON.parse(await readFile(path(key), "utf8")) as Review;
    } catch (e) {
      if (missing(e, "ENOENT")) return null;
      throw e;
    }
  }
  return {
    async read(keys) {
      const results = new Map<string, Review>();
      await Promise.all(
        keys.map(async (key) => {
          const value = await load(key);
          if (value) results.set(key, value);
        }),
      );
      return results;
    },
    async claim(key) {
      await prepare();
      const target = path(key);
      const lock = target + ".lock";
      const token = Date.now() + "-" + randomUUID();
      try {
        await writeFile(lock, token, { flag: "wx" });
      } catch (e) {
        if (!missing(e, "EEXIST")) throw e;
        const owner = await readFile(lock, "utf8").catch(() => "");
        if (owner && Number(owner.split("-")[0]) < Date.now() - leaseMs) {
          await unlink(lock).catch(() => undefined);
          return this.claim(key);
        }
        return null;
      }
      if (await load(key)) {
        await unlink(lock);
        return null;
      }
      return {
        async finish(review) {
          if ((await readFile(lock, "utf8")) !== token) return;
          if (review) {
            const temp = target + "." + token;
            await writeFile(temp, JSON.stringify(review));
            await rename(temp, target);
          }
          await unlink(lock);
        },
      };
    },
    async record(usage) {
      await prepare();
      await appendFile(
        join(dir, "usage.ndjson"),
        JSON.stringify({ at: new Date().toISOString(), ...usage }) + "\n",
      );
    },
  };
}

export function researchStore(firmId: string): ResearchStore {
  if (!canCreateAdminClient()) {
    if (process.env.NODE_ENV === "development")
      return localResearchStore(firmId);
    throw new ResearchError(
      "Shared research storage is unavailable. No paid request was made.",
    );
  }
  const db = createAdminClient();
  const table = () => db.from("desk_intelligence_briefs");
  return {
    async read(keys) {
      const results = new Map<string, Review>();
      if (!keys.length) return results;
      for (let i = 0; i < keys.length; i += 50) {
        const { data, error } = await table()
          .select("evidence_hash,output")
          .eq("firm_id", firmId)
          .eq("subject", version)
          .eq("method", "model")
          .in("evidence_hash", keys.slice(i, i + 50));
        if (error) throw error;
        for (const row of data) results.set(row.evidence_hash, row.output);
      }
      return results;
    },
    async claim(key) {
      // The existing firm/kind/subject/evidence unique index serializes workers.
      // Compare by row id on completion so a timed-out worker cannot overwrite a replacement.
      const kind = key.startsWith("article-")
        ? "news_digest"
        : "move_narrative";
      const { error: expired } = await table()
        .delete()
        .eq("firm_id", firmId)
        .eq("kind", kind)
        .eq("subject", version)
        .eq("evidence_hash", key)
        .eq("method", "rules")
        .lt("updated_at", new Date(Date.now() - leaseMs).toISOString());
      if (expired) throw expired;
      const id = randomUUID();
      const { error } = await table().insert({
        id,
        firm_id: firmId,
        kind,
        subject: version,
        evidence_hash: key,
        prompt_version: version,
        method: "rules",
        provider_name: "openai",
        model: process.env.OPENAI_DESK_INTEL_MODEL?.trim() || "gpt-6-luna",
      });
      if (error?.code === "23505") return null;
      if (error) throw error;
      return {
        async finish(review) {
          const query = review
            ? table().update({ method: "model", output: review })
            : table().delete();
          const { error } = await query
            .eq("firm_id", firmId)
            .eq("id", id)
            .eq("method", "rules")
            .select("id")
            .single();
          if (error) throw error;
        },
      };
    },
    record({ searches, ...usage }) {
      return recordUsage({
        ...usage,
        firmId,
        providerName: "openai",
        metadata: { searches },
      });
    },
  };
}

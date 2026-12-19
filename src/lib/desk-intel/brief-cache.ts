import type { z } from "zod";
import { getEnv } from "@/lib/env";
import { isJustPublished } from "./compile";
import { evidenceHash } from "./evidence";
import type { GenerateOptions } from "./generate";
import { deskIntelEnabled, hasAnyAiCredentials } from "./models";
import { DESK_INTEL_PROMPT_VERSIONS } from "./prompts";
import { firmIdFor, loadBrief, recordUsage, saveBrief } from "./store";
import type { DeskIntelEnvelope, DeskIntelKind, EvidencePack } from "./types";

export type BriefOwner = {
  firmId: string | null;
  id: string | null;
  isDemo?: boolean;
};

type BriefRequest<T> = {
  user: BriefOwner;
  kind: DeskIntelKind;
  subject: string;
  pack: EvidencePack;
  schema: z.ZodType<T>;
  options: GenerateOptions;
  generate: () => Promise<DeskIntelEnvelope<T>>;
};

const MAX_ENTRIES = 128;
const MODEL_TTL_MS = 60 * 60_000;
const RULES_TTL_MS = 45_000;
const memory = new Map<string, DeskIntelEnvelope<unknown>>();
const pending = new Map<string, Promise<DeskIntelEnvelope<unknown>>>();

export function resetDeskIntelMemory() {
  memory.clear();
  pending.clear();
}

function remember(key: string, envelope: DeskIntelEnvelope<unknown>) {
  memory.delete(key);
  if (memory.size >= MAX_ENTRIES) memory.delete(memory.keys().next().value!);
  memory.set(key, envelope);
}

function fresh(envelope: DeskIntelEnvelope<unknown>): boolean {
  const age = Date.now() - Date.parse(envelope.generatedAt);
  return (
    age >= 0 &&
    age < (envelope.method === "model" ? MODEL_TTL_MS : RULES_TTL_MS)
  );
}

export async function cachedOrGenerate<T>(
  input: BriefRequest<T>,
): Promise<DeskIntelEnvelope<T>> {
  const { user, kind, subject, pack, options } = input;
  // The progressive first paint must never wait for, or return, an AI overlay.
  if (options.rulesOnly || user.isDemo) return input.generate();

  const env = options.env ?? getEnv();
  const firmId = firmIdFor(user.firmId);
  const promptVersion = DESK_INTEL_PROMPT_VERSIONS[kind];
  const modelEnabled =
    kind !== "session_brief" &&
    deskIntelEnabled(env) &&
    (options.forceModel || hasAnyAiCredentials(env));
  const hash = evidenceHash({
    evidence: pack.identity,
    owner: kind === "book_risk" || kind === "grounded_ask" ? user.id : null,
    justPublished: pack.events
      .filter((e) => isJustPublished(e.publishedAt))
      .map((e) => e.id),
    models: modelEnabled
      ? [
          env.DESK_INTEL_MODEL_FAST,
          env.DESK_INTEL_MODEL_STRONG,
          env.ANTHROPIC_MODEL,
          env.GEMINI_MODEL,
        ]
      : null,
  });
  const lookup = { firmId, kind, subject, evidenceHash: hash, promptVersion };
  const key = JSON.stringify(lookup);
  if (!options.forceRefresh) {
    const hit = memory.get(key) as DeskIntelEnvelope<T> | undefined;
    if (hit && fresh(hit)) return { ...hit, cached: true };
    const active = pending.get(key) as
      Promise<DeskIntelEnvelope<T>> | undefined;
    if (active) return { ...(await active), cached: true };
  }

  async function resolve(): Promise<DeskIntelEnvelope<T>> {
    if (!options.forceRefresh) {
      const stored = await loadBrief<T>(lookup);
      if (
        stored &&
        fresh(stored) &&
        stored.kind === kind &&
        stored.subject === subject &&
        stored.promptVersion === promptVersion &&
        stored.evidenceHash === hash &&
        Array.isArray(stored.warnings)
      ) {
        const parsed = input.schema.safeParse(stored.data);
        if (parsed.success) {
          const hit = {
            ...stored,
            data: parsed.data,
            sources: pack.sources,
            cached: true,
          };
          remember(key, hit);
          return hit;
        }
      }
    }
    const started = Date.now();
    const envelope = {
      ...(await input.generate()),
      subject,
      evidenceHash: hash,
    };
    remember(key, envelope);
    const writes = [saveBrief(firmId, envelope, user.id)];
    if (
      envelope.model ||
      envelope.warnings.some((row) =>
        ["model_unavailable", "provider_failure", "model_failure"].includes(
          row.code,
        ),
      )
    ) {
      writes.push(
        recordUsage({
          firmId,
          purpose: kind,
          providerName: envelope.providerName ?? "unavailable",
          model: envelope.model,
          ok: envelope.method === "model",
          latencyMs: Date.now() - started,
          inputTokens: envelope.inputTokens ?? undefined,
          outputTokens: envelope.outputTokens ?? undefined,
          metadata: {
            method: envelope.method,
            evidenceHash: hash,
            warningCount: envelope.warnings.length,
            promptVersion,
            scheduled: user.id === null,
          },
        }),
      );
    }
    await Promise.all(writes);
    return envelope;
  }

  const work = resolve();
  pending.set(key, work);
  try {
    return await work;
  } finally {
    if (pending.get(key) === work) pending.delete(key);
  }
}

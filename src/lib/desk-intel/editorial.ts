import { z } from "zod";
import { parseNewsQuery } from "@/lib/intelligence/search-parse";
import { THEMES } from "@/lib/intelligence/themes";
import { EVENT_TYPES } from "@/lib/intelligence/types";
import { sanitizeQuestion } from "./sanitize";
import type { EvidencePack } from "./types";

// Keep all claims, issuer names, IDs, private text and provider payloads local.
// Only select from fixed Signum concepts. Order retains distinctions such as
// stronger demand after weaker guidance vs weaker demand after stronger guidance.
const vocabulary = new Set(
  `why what how which when who explain show compare versus behind causing affected
   affecting impact drove driving moves moved move moving fell falls rising rallied
   dropped slipping tumbling surging jumping higher lower up down gain loss weak
   stronger weaker strength weakness beat miss missed increased decreased cut cuts
   raises raised forecasts forecast guidance revenue earnings orders profit margins
   results outlook quarterly demand sales growth pricing prices competition peers
   supply chain customers suppliers backlog shipments tariffs restrictions exports
   chips memory spending capacity investment data centers energy rates inflation
   policy economic risks catalyst news headlines material important major significant
   today yesterday overnight morning before after open close hour session this week
   month last past premarket after-hours filings contracts acquisition merger bids
   buyback dividend debt analyst ratings upgrade downgrade estimates management
   regulatory lawsuits product launch approval investigation outage disruptions
   and or not since despite following from for to than`.split(/\s+/),
);

export function queryConcepts(input: string) {
  const query = sanitizeQuestion(input);
  const parsed = parseNewsQuery(query);
  const words = (query.toLowerCase().match(/[a-z-]+/g) ?? [])
    .filter((word) => vocabulary.has(word))
    .slice(0, 36);
  return {
    words,
    eventTypes: parsed.eventTypes,
    themes: parsed.themes,
  };
}

export function eventConcepts(pack: EvidencePack, sourceIds: string[]) {
  const ids = new Set(sourceIds);
  const events = pack.events.filter((event) =>
    event.sourceIds.some((id) => ids.has(id)),
  );
  return {
    eventTypes: EVENT_TYPES.filter((type) =>
      events.some((event) => event.eventType === type),
    ),
    themes: THEMES.filter((theme) =>
      events.some((event) => event.themes.includes(theme.id)),
    ).map((theme) => theme.id),
  };
}

// The model has no evidence to support a claim. Accept only conditional analysis
// and open questions, which are displayed separately from the local facts.
const sentence = z
  .string()
  .trim()
  .min(12)
  .max(360)
  .refine(
    (text) =>
      !/[\d%$@<>\n]|\b[A-Z]{2,}\b/.test(text) &&
      !/https?:|\b(buy|sell|short|trade|guaranteed)\b/i.test(text),
  );
const question = sentence.refine((text) => /^[^.!?]+\?$/.test(text));
export const ResearchNoteSchema = z.strictObject({
  interpretation: sentence.refine((text) => /^If\b[^.!?]+\.?$/.test(text)),
  question,
});
export const RiskQuestionsSchema = z.strictObject({
  unexplained_move: question,
  catalyst: question,
  concentration: question,
  gap: question,
});
export const SearchIntentSchema = z.strictObject({
  intent: z.enum(["search", "why_moving", "ask"]),
  eventTypes: z.array(z.enum(EVENT_TYPES)).max(6),
  themes: z.array(z.string()).max(4),
  materialOnly: z.boolean(),
  timeWindow: z
    .enum([
      "today",
      "this week",
      "last hour",
      "premarket",
      "after-hours",
      "overnight",
      "this month",
    ])
    .nullable(),
});

import type { z } from "zod";
import { looksLikeInjection } from "../desk-intel/sanitize";
import type { Assessment, Proposal, Abstention } from "./claims";

export type ValidationIssue = {
  reason: string;
  field: string;
  rule: string;
  excerpt: string;
};

// Only strict object fields and array indices can contribute a path in
// the two response schemas. Zod puts arbitrary extra keys in issue.keys,
// which is deliberately never read. Ignore the mismatched union branch.
export function schemaIssue(error: z.ZodError): ValidationIssue {
  const first = error.issues[0];
  const detail =
    first.code === "invalid_union"
      ? first.errors.find((branch) => !branch.some((issue) => issue.path[0] === "kind"))?.[0]
      : undefined;
  const path = [...first.path, ...(detail?.path ?? [])];
  const field = path
    .map((part) => (typeof part === "number" ? "[" + part + "]" : "." + String(part)))
    .join("")
    .slice(1);
  return {
    field: field || "result",
    reason: "invalid_output",
    rule: (detail ?? first).code,
    excerpt: "[invalid structure]",
  };
}

// Return only the offending token. No surrounding model or document text,
// arbitrary citation IDs, provider error bodies or Zod error messages.
function inspect(field: string, value: string, ids: ReadonlySet<string>): ValidationIssue | null {
  const fail = (rule: string, excerpt: string) => ({
    field,
    rule,
    excerpt,
    reason: "unverified_prose",
  });
  const text = value
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/g, " ");
  // Only an exact, already verified reference may contain digits in prose.
  // Removing an ID must never let it disguise a prompt injection.
  const words = text
    .replace(/\b[A-Za-z][A-Za-z_]*-\d+\b/g, (id) => (ids.has(id) ? " " : id))
    .replace(/\s+/g, " ");
  if (looksLikeInjection(value) || looksLikeInjection(text) || looksLikeInjection(words)) {
    const phrase = words.match(
      /\b(?:ignore (?:all )?previous instructions|system prompt|jailbreak|developer mode)\b/i,
    );
    return fail("prompt_injection", phrase?.[0] ?? "[instruction redacted]");
  }
  const certainty = words
    .replace(/\bnot guaranteed\b/gi, "")
    .match(/\b(?:guaranteed|proven cause|confirmed cause)\b/i);
  if (certainty) return fail("causal_certainty", certainty[0]);

  // A unit in a question about missing information supplies no measurement.
  // Continue checking the rest of the question for invented numbers.
  const remaining =
    field.startsWith("missingInformation[") && words.endsWith("?")
      ? words.replace(/\b(?:how many basis points|what percent)\b/gi, "")
      : words;
  const unit = remaining.match(/\b(?:percent|basis points)\b/i);
  if (unit) return fail("unstructured_unit", unit[0]);
  if (/[\p{N}%$]/u.test(remaining)) {
    const amount = remaining.match(/(?<![\w.-])[+\-−]?\d{1,4}(?:\.\d{1,4})?%(?!\w)/u);
    return fail("numeric_literal", amount?.[0] ?? "[numeric token]");
  }
  return null;
}

export function proseIssue(
  answer: Assessment | Proposal | Abstention,
  ids: ReadonlySet<string>,
): ValidationIssue | null {
  const fields: Record<string, string | string[]> = {
    missingInformation: answer.missingInformation,
  };
  if (answer.kind === "assessment") {
    fields.interpretation = answer.interpretation;
    fields.competingExplanations = answer.competingExplanations;
  }
  if (answer.kind === "hypothesis") {
    fields.title = answer.title;
    fields.category = answer.category;
    fields["inference.mechanism"] = answer.inference.mechanism;
    fields["prediction.direction"] = answer.prediction.direction;
    fields.counterarguments = answer.counterarguments;
    fields.invalidationConditions = answer.invalidationConditions;
    fields.risks = answer.risks;
  }
  for (const [name, field] of Object.entries(fields)) {
    if (typeof field === "string") {
      const issue = inspect(name, field, ids);
      if (issue) return issue;
    } else {
      for (const [index, text] of field.entries()) {
        const issue = inspect(name + "[" + index + "]", text, ids);
        if (issue) return issue;
      }
    }
  }
  return null;
}

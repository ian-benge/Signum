"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, Search } from "lucide-react";
import { pollWhileVisible } from "@/lib/dashboard/visible-poll";
import {
  HOLDINGS_PER_BATCH,
  articleUrl,
  researchArticles,
  type ResearchResult,
} from "@/lib/desk-intel/research";
import type { HoldingsHeadline } from "@/lib/intelligence/holdings-news";

async function requestResearch(
  body: string,
  signal: AbortSignal,
  onRateLimit?: (seconds: number) => void,
): Promise<ResearchResult> {
  const response = await fetch("/api/intel/research", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body,
    signal,
  });
  const json = await response.json().catch(() => null);
  // Only retry the desk's own pre-generation rate limit, never a paid provider call.
  if (
    response.status === 429 &&
    onRateLimit &&
    Number.isInteger(json?.retryAfterSec) &&
    json.retryAfterSec > 0 &&
    json.retryAfterSec <= 60
  ) {
    onRateLimit(json.retryAfterSec);
    await new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      const timer = setTimeout(resolve, json.retryAfterSec * 1000);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(signal.reason);
        },
        { once: true },
      );
    });
    return requestResearch(body, signal);
  }
  if (!response.ok || !json?.usage)
    throw new Error(
      typeof json?.error === "string"
        ? json.error
        : "Desk research is unavailable.",
    );
  return json as ResearchResult;
}

function summary(result: ResearchResult) {
  const { usage, pending, reused } = result;
  const empty = result.withoutEvidence ?? 0;
  const findings = Math.max(0, (result.fresh ?? 0) - empty);
  return [
    findings
      ? `${findings} fresh review${findings === 1 ? "" : "s"} with evidence`
      : null,
    empty
      ? `${empty} check${empty === 1 ? "" : "s"} completed without a new verified catalyst`
      : null,
    usage.requests && !findings && !empty ? "No new findings" : null,
    !usage.requests && reused && !pending && !result.warning
      ? "Using saved research"
      : null,
    usage.requests
      ? usage.requests +
        (usage.requests === 1 ? " API request" : " API requests")
      : "No new API requests",
    usage.searches
      ? usage.searches + (usage.searches === 1 ? " web step" : " web steps")
      : null,
    usage.requests
      ? (usage.inputTokens + usage.outputTokens).toLocaleString() + " tokens"
      : null,
    reused ? reused + " reused" : null,
    pending ? "Another review is running" : null,
    result.note,
  ]
    .filter(Boolean)
    .join(" · ");
}

function combine(results: ResearchResult[]): ResearchResult {
  const moves = new Map<string, ResearchResult["moves"][number]>();
  const combined: ResearchResult = {
    articles: {},
    moves: [],
    usage: { requests: 0, searches: 0, inputTokens: 0, outputTokens: 0 },
    reused: 0,
    fresh: results.reduce((count, r) => count + (r.fresh ?? 0), 0),
    withoutEvidence: results.reduce(
      (count, r) => count + (r.withoutEvidence ?? 0),
      0,
    ),
    pending: false,
  };
  for (const result of results) {
    Object.assign(combined.articles, result.articles);
    for (const row of result.moves) moves.set(row.ticker, row);
    combined.reused += result.reused;
    combined.pending ||= result.pending;
    combined.note ||= result.note;
    for (const field of [
      "requests",
      "searches",
      "inputTokens",
      "outputTokens",
    ] as const) {
      combined.usage[field] += result.usage[field];
    }
  }
  combined.moves = [...moves.values()];
  combined.issues = [...new Set(results.flatMap((r) => r.issues ?? []))];
  combined.warning = [
    ...new Set(results.map((r) => r.warning).filter(Boolean)),
  ].join(" ");
  return combined;
}

export function useDeskResearch(
  access: "admin" | "read" | undefined,
  symbols: string[],
  stories: HoldingsHeadline[],
  session: string,
) {
  const [saved, setSaved] = useState<{
    session: string;
    data: ResearchResult;
  }>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [warning, setWarning] = useState("");
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const batches = useMemo(() => {
    const result = [];
    for (let i = 0; i < Math.max(1, symbols.length); i += HOLDINGS_PER_BATCH) {
      const tickers = symbols.slice(i, i + HOLDINGS_PER_BATCH);
      result.push({
        tickers: i === 0 ? ["SPY", ...tickers] : tickers,
        articles: researchArticles(stories, tickers),
      });
    }
    return result;
  }, [stories, symbols]);
  const keys = access
    ? JSON.stringify({
        tickers: ["SPY", ...[...symbols].sort()],
        urls: [
          ...new Set(
            stories
              .map(({ article }) =>
                articleUrl(article.canonicalUrl || article.url),
              )
              .filter((url): url is string => !!url),
          ),
        ].sort(),
      })
    : "";

  useEffect(() => () => controller.current?.abort(), []);
  // Price ticks and automatic polls can only load previously saved results.
  useEffect(() => {
    if (!keys || busy) return;
    const { tickers, urls } = JSON.parse(keys) as {
      tickers: string[];
      urls: string[];
    };
    return pollWhileVisible(async (signal) => {
      const id = generation.current;
      try {
        const results = [];
        for (let i = 0; i < tickers.length || i * 2 < urls.length; i += 80) {
          results.push(
            await requestResearch(
              JSON.stringify({
                action: "read",
                tickers: tickers.slice(i, i + 80),
                urls: urls.slice(i * 2, i * 2 + 160),
              }),
              AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
            ),
          );
        }
        if (!signal.aborted && id === generation.current)
          setSaved({ session, data: combine(results) });
      } catch {
        // A temporary cache failure leaves existing evidence available.
      }
    }, 5 * 60_000);
  }, [keys, session, busy]);

  async function run() {
    if (controller.current || access !== "admin") return;
    const active = new AbortController();
    controller.current = active;
    generation.current++;
    setBusy(true);
    setWarning("");
    const results: ResearchResult[] = [];
    try {
      for (const batch of batches) {
        if (active.signal.aborted) return;
        const progress =
          `Checking company and peer news for ${batch.tickers.join(", ")}` +
          (batches.length > 1
            ? ` · ${results.length + 1} of ${batches.length}`
            : "");
        setNotice(progress);
        const result = await requestResearch(
          JSON.stringify({ action: "research", ...batch }),
          AbortSignal.any([active.signal, AbortSignal.timeout(185_000)]),
          (seconds) => setNotice(`${progress} · Resuming in ${seconds}s`),
        );
        results.push(result);
        setSaved((previous) => ({
          session,
          data: combine([
            ...(previous?.session === session ? [previous.data] : []),
            result,
          ]),
        }));
        // Per-topic restrictions and incomplete reviews never stop other batches.
        if (result.providerBlocked) break;
      }
      const total = combine(results);
      setNotice(summary(total));
      setWarning(
        [
          total.warning,
          results.length < batches.length
            ? "The provider blocked further requests."
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (error) {
      if (!active.signal.aborted) {
        setNotice(results.length ? summary(combine(results)) : "");
        setWarning(
          error instanceof Error
            ? error.message
            : "Research unavailable. Try again later.",
        );
      }
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }

  const button =
    access === "admin" ? (
      <button
        type="button"
        onClick={run}
        disabled={busy}
        title={`Research public company groups and SPY on the web. Match your ${symbols.length} holdings and article URLs locally. Reuse saved results. Up to ${batches.length + batches.filter((b) => b.articles.length > 0).length} paid web research requests.`}
        className="inline-flex min-h-7 items-center gap-1.5 rounded border border-[var(--ib-border-control)] px-2 text-xs font-medium text-[var(--ib-text-primary)] hover:bg-[var(--ib-surface-2)] disabled:opacity-60"
      >
        {busy ? (
          <LoaderCircle className="size-3 animate-spin" aria-hidden />
        ) : (
          <Search className="size-3" aria-hidden />
        )}
        {busy ? "Researching…" : "Research moves"}
      </button>
    ) : null;
  const status =
    button && (notice || warning) ? (
      <div
        role="status"
        aria-live="polite"
        className="px-3.5 py-1.5 text-[11px] leading-4 text-[var(--ib-text-muted)]"
      >
        {notice}
        {warning && <p className="text-[var(--state-warning)]">{warning}</p>}
      </div>
    ) : null;
  return {
    button,
    status,
    busy,
    hasWarning: Boolean(warning),
    data: access && saved?.session === session ? saved.data : undefined,
  };
}

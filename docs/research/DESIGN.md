# Signum Research Engine

Session 1 mapped Signum at `1068d92`. Session 2 added the offline graph. Session 3 adds a deterministic Supervisor and one read-only follow-up. See the [build guide](SIGNUM_CODEX_GUIDE.md) for scope and the [handoff](STATUS.md) for checks and next steps.

**Who waits for whom?** Supervisor waits for Quant and Catalyst. Synthesis waits for the final research decision. The CLI and tests are the only callers. No Desk request, alert, dashboard or scheduled job waits for this graph.

```mermaid
flowchart TB
  subgraph Existing["Signum today"]
    Q["Quote cache + stored news"] --> M["Move attribution"]
    M --> D["Desk evidence + book risk"]
    B["Open lots"] --> D
    D --> A["In-app risk flags · book email off"]
    T["Position opened or closed"] --> P["Opt-in trade mail"]
    C["Active theme members + Yahoo bars + SPY"] --> R["Market Rotation"]
  end
  subgraph Offline["Session 3 · local process only"]
    Start([START]) --> S["LoadSnapshot · fixed cutoff · 0 of 1 spent"]
    F["QFLX fixture"] -. private input .-> S
    S --> X["Quant"]
    S --> Y["Catalyst"]
    X -->|observation| J["Join both specialists"]
    Y -->|candidate| J
    J --> U{"Supervisor"}
    U -->|follow_up| L["FollowUp · filter and spend attempt"]
    I["Read-only news index"] -. private input .-> L
    L -->|findings · 1 of 1 spent| U
    U -->|synthesize| H["Synthesis · once"]
    H --> V["Verify against both sources"]
    V --> Done([END])
  end
```

## Run the offline graph

Run each PowerShell command independently from the repository root with dependencies installed. No credentials or network access are needed.

```powershell
npm.cmd run research:demo
npm.cmd run research:demo -- --follow-up
npm.cmd run research:demo -- --no-news
npm.cmd run research:demo -- --late
npm.cmd run research:demo -- --unknown
npm.cmd run research:demo -- --missing-prices
npm.cmd test -- src/lib/research-engine
```

### Observed execution traces

The [CLI](../../scripts/research-demo.ts) streams one execution per command. [traceEvent](../../src/lib/research-engine/trace.ts) projects each write to `node`, `evidenceIds` and `status`. Never print the full update. The table condenses the six traces. All start with LoadSnapshot and the two specialists, then end with one Synthesis and one Verify. Either specialist may finish first.

| Scenario | Supervisor statuses in order | FollowUp IDs | Verify IDs | Verdict |
| --- | --- | --- | --- | --- |
| Default or `--existing` | snapshot_match | skipped | close-1, price-1, news-1 | supported |
| `--follow-up` | follow_up → follow_up_match | news-2 | close-1, price-1, news-2 | supported |
| `--no-news` | follow_up → budget_exhausted | ∅ | close-1, price-1 | unresolved |
| `--late` | follow_up → budget_exhausted | ∅ | close-1, price-1 | unresolved |
| `--unknown` | follow_up → budget_exhausted | ∅ | close-1, price-1 | unresolved |
| `--missing-prices` | missing_prices | skipped | close-1 | unresolved |

The successful follow-up emitted these JSON lines. Notice that Catalyst finished with no news and its original result stayed intact.

```jsonl
{"node":"LoadSnapshot","evidenceIds":["close-1","price-1"],"status":"completed"}
{"node":"Catalyst","evidenceIds":[],"status":"completed"}
{"node":"Quant","evidenceIds":["close-1","price-1"],"status":"completed"}
{"node":"Supervisor","evidenceIds":[],"status":"follow_up"}
{"node":"FollowUp","evidenceIds":["news-2"],"status":"completed"}
{"node":"Supervisor","evidenceIds":[],"status":"follow_up_match"}
{"node":"Synthesis","evidenceIds":["close-1","price-1","news-2"],"status":"completed"}
{"node":"Verify","evidenceIds":["close-1","price-1","news-2"],"status":"supported"}
```

### Read the code in execution order

1. **Follow the edges** in [graph.ts](../../src/lib/research-engine/graph.ts). `compile()` checks the wiring. Each `invoke` or `stream` starts a fresh run. Two outgoing edges from LoadSnapshot schedule Quant and Catalyst in the same LangGraph step. The diagram's join is one array edge, `addEdge(["Quant", "Catalyst"], "Supervisor")`. Both updates become visible before Supervisor runs. A null finding counts as a completed branch.
2. **Inspect the inputs** in [fixture.ts](../../src/lib/research-engine/fixture.ts) and [state.ts](../../src/lib/research-engine/state.ts). Quillflux Robotics (QFLX) rises from $100 to $104. The last observation is at 14:34:58 UTC and becomes available at the 14:35 cutoff. The separate news index can hold an article the initial snapshot omitted. `RunSchema` accepts only symbol and cutoff. The graph keeps private copies of the fixtures. Each node returns a partial update to typed state channels.
3. **Step through Supervisor** in [nodes.ts](../../src/lib/research-engine/nodes.ts). With no valid price pair, news cannot fill the gap. Otherwise `selectCandidate` looks for a contract award within the measured interval. A match ends the search. A missing match allows one lookup if budget remains. Supervisor checks for success before exhaustion so a hit on the last attempt counts.
4. **Separate deciding from routing.** Supervisor writes `researchDecision`. LangGraph calls `routeResearch` with that update applied. The map passed to `addConditionalEdges` translates `follow_up` to FollowUp and `synthesize` to Synthesis. Only one successor runs. Adding an unconditional edge to Synthesis would also schedule it while research was pending.
5. **Trace the loop** in [follow-up.ts](../../src/lib/research-engine/follow-up.ts) and [evidence.ts](../../src/lib/research-engine/evidence.ts). The fake index searches by symbol and publication time. The node checks first availability, event, price window and IDs before writing results. Even an empty response changes attempts from 0 to 1. The return edge goes directly to Supervisor, bypassing the join and initialization. The remaining budget falls from 1 to 0 on the only cycle. Supervisor can run at most twice, giving six node completions without a search or eight with one. No recursion error is needed to stop.
6. **Check the claim** in [nodes.ts](../../src/lib/research-engine/nodes.ts) and [verify.ts](../../src/lib/research-engine/verify.ts). Synthesis keeps Quant's observation and takes the first eligible matching article in fixture order. Verify rechecks timing, issuer and ID uniqueness across both sources, checks even uncited follow-up findings, recomputes the return and resolves the cited event. It ignores the routing decision and specialist summaries. A genuine article with a fabricated +50% return fails. A gain and a matching award support only a possible positive reaction. Cause stays unknown.
7. **Read the proofs** in [graph.test.ts](../../src/lib/research-engine/graph.test.ts). Two promise gates force each specialist to finish first in turn. Other tests exhaust the update stream, count search and synthesis calls, and run one compiled graph concurrently at two cutoffs. One invocation can find the article while the other exhausts its own budget.

### Walk one state transition

For `--follow-up`, LoadSnapshot initializes attempts to 0 and findings to an empty array. Catalyst returns null. Supervisor writes `follow_up`, missing evidence `news` and a null termination reason. FollowUp accepts `news-2` and spends the attempt. On the second visit, Supervisor writes `synthesize`, clears the gap and records `follow_up_match`. With `--late`, the lookup returns the same publication but the node drops it. The second visit keeps the gap and records `budget_exhausted`. Both hypotheses retain +4%. A missing price yields a null observation. Two equal prices yield 0%.

**Exercise.** Compare `followUpArticle.availableAt` in [fixture.ts](../../src/lib/research-engine/fixture.ts) with the one-millisecond change in [research-demo.ts](../../scripts/research-demo.ts). Which check in `isEligible` excludes the late article? Explain why a 09:30 publication first available at 09:40 cannot support a 09:35 run, even if the search executes later.

## Trace 1 · A holding moves

Follow a **fictional** equity up 4% during regular trading. Assume it is open, present on the tape, has no matching news or peer evidence, and survives the selection limits below. There are three views of this event.

### The scheduled Desk path

1. **Collect prices.** [Cron tick](../../src/app/api/cron/tick/route.ts) and [dashboard loading](../../src/lib/dashboard/snapshot.ts) can call `runMarketDataRefresh` in [refresh-service.ts](../../src/lib/market-data/refresh-service.ts). [buildUniverse](../../src/lib/market-data/universe.ts) puts fixed index, cross-asset, sector and infrastructure symbols ahead of positions, then watchlists and report symbols. The default cap is 80. Holding a name does not guarantee a quote.
2. **Normalize and cache.** [MarketDataRouter](../../src/lib/market-data/router.ts) requests snapshots, with a quote fallback in refresh. [Defaults](../../src/lib/env.ts) select Alpaca and no fallback. Massive and Finnhub are configurable alternatives. Extended hours can add a Yahoo overlay. [MarketDataCache](../../src/lib/market-data/cache.ts) keeps process-local quotes and movers, retaining stale values on failure. [persistLatestQuoteObservationsSafe](../../src/lib/market-data/persist-latest.ts) separately upserts catalogued symbols on a best-effort basis.
3. **Bind the book.** [Cron intel](../../src/app/api/cron/intel/route.ts) calls [loadCronDeskPack](../../src/lib/desk-intel/context.ts). It combines `quotesFromMarketCache()`, `getIntelligenceBundle` with news ingest disabled, open tickers and the catalyst calendar. The quote source is the current process's dashboard tape and movers. A cold worker can have stored news but no local tape. This path does not reload latest quotes from Supabase. Scheduled context supplies ticker membership without lot-level P&L.
4. **Detect and attribute.** [service.ts](../../src/lib/intelligence/service.ts) projects prices into [QuoteContext](../../src/lib/intelligence/types.ts). [detectSignificantMove](../../src/lib/intelligence/move-detect.ts) ignores a closed session. [flagsFor](../../src/lib/watchlists/analytics.ts) uses absolute move ≥3%, relative volume ≥1.8×, extended move ≥1.5% or peer gap ≥2.5% when available. The detector also checks ≥5% absolute and ≥3× volume directly. [attributeMove](../../src/lib/intelligence/attribution.ts) matches events by publication window, entity and source. Primary company disclosure, multiple event types, likely reporting, sympathy and unknown are distinct. A verified disclosure alone cannot establish price causality.
5. **Compile risk.** [buildEvidencePack](../../src/lib/desk-intel/evidence.ts) joins by uppercase ticker, marks `inBook`, sanitizes text, resolves source IDs and hashes content. It keeps up to 24 moves, prioritizing focus names. [getScheduledDeskIntel](../../src/lib/desk-intel/service.ts) runs session and book generation together. [compileBookRisk](../../src/lib/desk-intel/compile.ts) skips residual lots where position data exists. The example yields a high-severity `unexplained_move` in the rules baseline. An empty news store on a cold read can instead yield an empty moves array. **No observation and an observed move with unknown cause are different states.**
6. **Leave delivery alone.** The cron awaits Desk generation before calling [scheduleUnexplainedBookAlerts](../../src/lib/desk-intel/book-alerts.ts). [Email policy](../../src/lib/email/policy.ts) currently returns early for book and report mail. The dormant book sender filters high-severity unexplained names and uses a firm/ticker/UTC-date cache marker. [Position alerts](../../src/lib/positions/alerts.ts) handle opens and closes separately with owner opt-in and deferred delivery. Scanner alerts are separate again. Keep research out of all three call chains, including their deferred callbacks.

### Where news enters

- The tick forces [getIntelligenceBundle](../../src/lib/intelligence/service.ts). [ingestMarketNews](../../src/lib/intelligence/ingest.ts) merges general RSS and optional Finnhub, targeted company and issuer news, optional Massive reference news and SEC EDGAR material filings. Explicit market searches can add Yahoo ticker RSS. The general request asks for 80 items, company priority takes 12 symbols, the [Finnhub adapter](../../src/lib/providers/finnhub/news.ts) takes eight, Massive requests 40 items and EDGAR contributes up to 20 material filings over a two-day window. These are application bounds.
- [assembleEvents](../../src/lib/intelligence/assemble.ts) clusters `NormalizedNewsItem` records, resolves entities, classifies events, scores novelty and materiality, and links themes and peers. [store.ts](../../src/lib/intelligence/store.ts) upserts incoming items and supports full-text search. The usual recent read takes up to 400 rows over 48 hours by publication time. The bundle cache normally lasts five minutes, company lookups two minutes. `ingest: false` can reuse a cached bundle without checking its age. On a cache miss it reads stored items.
- [newsWindowForSession](../../src/lib/intelligence/windows.ts) starts regular attribution at Chicago midnight and uses the last completed 4 p.m. Eastern regular close for extended sessions. [Focused search](../../src/lib/intelligence/focus.ts) can widen the window and allow weaker matches through its callers. [GET /api/news](../../src/app/api/news/route.ts) parses queries, searches and hydrates evidence. `freshness=cached` suppresses news ingestion, but missing focus quotes can still trigger a provider lookup.
- [GET /api/intel/move](../../src/app/api/intel/move/route.ts) calls `getMoveNarrative` → `loadDeskPack` with a priority ticker. Priority hydration explicitly enables company ingestion and can persist stories. [GET /api/intel/book-risk](../../src/app/api/intel/book-risk/route.ts) includes a position snapshot when unlocked. These request handlers can perform I/O and generation. Calling them from research would inherit those side effects.

### What the dashboard actually displays

[LiveMarketOverview](../../src/components/dashboard/LiveMarketOverview.tsx) loads [GET /api/dashboard?view=book](../../src/app/api/dashboard/route.ts) separately. [loadDashboardBookImpact](../../src/lib/dashboard/book-impact-load.ts) requests the current owner's open lots across books. [buildPositionsSnapshot](../../src/lib/positions/service.ts) uses [position quotes](../../src/lib/positions/market.ts) with a 10-second live batch cache and fallback marks. [enrichPosition](../../src/lib/positions/math.ts) signs `dayPercent` by side. [stockMoves](../../src/lib/desk-intel/research.ts) reverses that sign for shorts and excludes option premiums from underlying returns. For a short, a −4% position return can mean the stock rose 4%.

[SessionIntelligence](../../src/components/intel/SessionIntelligence.tsx) combines dashboard events with cached news for holdings and theme peers every five minutes while visible. [selectHoldingsHeadlines](../../src/lib/intelligence/holdings-news.ts) identifies direct and related stories. Up to five candidate symbols plus SPY get 15-minute [provider bars](../../src/app/api/market/bars/route.ts). [holdingsImpact](../../src/lib/intelligence/holdings-impact.ts) compares marks near publication with marks 30–60 minutes later and measures excess return when SPY aligns. That reaction becomes knowable only after the later mark. The [review hook](../../src/components/intel/DeskResearch.tsx) reads saved reviews and supports explicit admin generation.

**Future read point.** In an independent server-side adapter, select authorized, timestamped quote observations and original news versions before projection. Apply the cutoff before clustering, ranking or calculating any reaction. Reuse deterministic attribution with an explicit clock and project only allowed facts and source IDs. Recheck evidence references after truncation. Never pass the whole Desk pack or `modelEvidenceView` to a research model or trace. Both can contain private book context.

## Trace 2 · A theme beats SPY

1. [MarketRotation.tsx](../../src/components/dashboard/MarketRotation.tsx) requests sector data, then [GET /api/dashboard/rotation?scope=themes](../../src/app/api/dashboard/rotation/route.ts) once a day-window mark is available. It requests `extended=1` for longer baselines and checks the sector and theme day marks for alignment. Demo and fixture requests return null.
2. [listStoredSectors](../../src/lib/watchlists/store.ts) reads firm-scoped `sectors`, `sector_instruments` and `instruments`. [rotationBaskets](../../src/lib/market-data/rotation.ts) takes active `CoverageSector` themes, canonicalizes and deduplicates symbols, and removes SPY and benchmark-role members. The sector view uses 11 sector ETFs, excluding SMH. News theme associations and editable coverage baskets have different membership rules.
3. The route directly fetches Yahoo Finance chart data for SPY and members, outside the quote router. [parseYahooChartBars](../../src/lib/market-data/earnings/yahoo.ts) parses regular-session five-minute bars and optional daily history. The route caps concurrency at 12 symbol tasks, one attempt each, with an 8-second fetch timeout and 15-second overall signal. Intraday and daily fetches can overlap. Revalidation is 60 seconds and one hour respectively, with a private 30-second response cache. Unavailable coverage or missing SPY history yields 503. Missing member marks reduce coverage.
4. [rotationSchedule and buildRotation](../../src/lib/market-data/rotation.ts) use the Chicago trading calendar, including holidays and early closes. Day, opening hour, week and month use opening prices. Midday and closing hour use the preceding bar close. Three months, six months and year to date can use matching daily opens. Each window uses the last completed SPY bar in the selected session and requires member prices at the same endpoints.
5. `rankBaskets` requires at least two priced names and at least half the basket. It averages member percentage returns equally, subtracts SPY's percentage return, then ranks by spread. `ThemeRotationRow` includes leader, breadth (`beating`) and `priced/total`. In the [rotation test](../../src/lib/market-data/rotation.test.ts), two of three members return +2% and +1%. SPY returns +1%. The basket returns +1.5%, leads by **0.5 percentage points**, and one member beats SPY. This measures relative strength. Fund-flow claims require separate flow evidence.

**Future read point.** Capture an authorized `RotationSnapshot` independently or call the pure `buildRotation` with frozen bars, membership, daily opens and clock. Retain the member list, input versions, benchmark and coverage with each result. Avoid polling the UI or adding graph work to the route. No durable rotation history or historical basket version was found on this path.

## Can we reconstruct what was known?

**Only partially.** An event timestamp answers when something happened. An availability timestamp answers when Signum could first use that exact version. A run cutoff is the latest allowed knowledge time. These clocks diverge during delayed ingestion, backfills and revisions.

| Evidence | What survives in this checkout | Historical limitation |
| --- | --- | --- |
| News | [market_news_items](../../supabase/migrations/20260815140000_market_news_intelligence.sql) has `published_at`, `retrieved_at`, `created_at`, `updated_at`, raw JSON and a search vector. | Upsert by provider and external ID can replace retrieval time and content. Creation is a first-insert clue for the row. Loaders select raw JSON. `toHeadline` drops retrieval time and `eventsToHeadlines` sets it to publication time. A cluster can gain sources later. |
| Prices | [market_observations_latest](../../supabase/migrations/20260811000000_market_data_realtime.sql) stores provider, retrieval and persistence times, feed, latency and permitted surfaces. | Each firm/instrument/provider/feed key is overwritten. Dashboard `dataCutoff` tracks the latest tape time with fallbacks. `QuoteContext` loses per-quote clocks and `EvidencePack.asOf` comes from bundle fetch time. Neither proves availability for each input. |
| Rotation | `barStart` labels the interval. `RotationWindow.through` is the matched bar end. `observedAt` uses the route clock sampled before fetch. | No individual bar receipt time or membership vintage. Rebuilding past windows from today's members risks selection bias. A missing mark is not a zero return. |
| Reports and scanner | [Report pipeline](../../src/lib/reports/pipeline.ts) uses [freezeReportMarketSnapshot](../../src/lib/market-data/report-snapshot.ts). [Scanner storage](../../src/lib/scanner/store.ts) inserts `scanner_feature_history.captured_at` for ranked or alerted names. [Replay](../../src/app/api/scanner/replay/route.ts) queries prior features. | Useful precedents with limited coverage. SQL definitions for `market_bars` and `report_market_snapshots` alone do not establish a populated historical feed. Scanner selection omits other candidates. |
| Macro and earnings | [Catalyst storage](../../src/lib/market-data/catalyst-store.ts) replaces Forex Factory date ranges in `economic_events`. [Earnings archive](../../src/lib/market-data/earnings/archive.ts) merges and upserts [ticker/report-date records](../../supabase/migrations/20261218000000_earnings_report_archive.sql). | Scheduled time or report date cannot date a surprise, correction or subsequent reaction. Both need version-level availability before historical use. |

**Cutoff rule used by the offline graph.** Freeze one UTC cutoff. For observed facts, require event time or bar completion and the version's first availability at or before that cutoff. An article published at 09:30 and first seen at 09:40 cannot support a 09:35 run. The fixture loader excludes unknown availability and requires event time ≤ availability ≤ cutoff. Future historical adapters must report gaps and preserve original versions when later corrections arrive. A future scheduled release may be a known risk if its schedule was already available. Its eventual actual value must remain hidden.

## Existing integration boundaries

### Permissions and capacity

- [Session](../../src/lib/auth/session.ts), [authorization](../../src/lib/auth/authorize.ts) and [permissions](../../src/lib/domain/permissions.ts) grant `viewDashboard` to members and admins. The [initial schema](../../supabase/migrations/20260810000000_init.sql) scopes sector reads by firm. News is market-wide for active members. [Desk briefs](../../supabase/migrations/20260815212113_desk_intelligence.sql) are firm-readable. Both news and briefs are written through privileged server clients.
- [Firm visibility](../../supabase/migrations/20260826020000_positions_firm_select.sql) allows active firm members to read positions and books. [Removed accounts](../../supabase/migrations/20260826030000_remove_brokerage_accounts.sql) retain lots while restricting authenticated position reads. [loadOpenPositionTickers](../../src/lib/positions/store.ts) explicitly filters inactive books with its admin client and applies firm and owner filters only when supplied. Interactive Desk passes both, scheduled Desk passes the configured firm, and default refresh passes neither. A future privileged reader must require explicit scope, preserve visibility and exclude removed books. Do not infer ownership from a symbol in the shared cache.
- [Licensing](../../src/lib/market-data/licensing.ts) distinguishes `dashboard_display`, `server_calculations`, `derived_charts`, `archived_normalized` and `ai_analysis_input`. Rotation checks display permission. Single-user development omits the latter two permissions. Check each intended use and source before live integration, including retention and model input. The code cannot verify vendor contracts.
- [Desk rate limits](../../src/lib/desk-intel/rate-limit.ts) are process-local, per 60 seconds. Per user, [move](../../src/app/api/intel/move/route.ts) allows 40 requests, [moves](../../src/app/api/intel/moves/route.ts) allows 20 with up to eight tickers each, and book risk, [ask](../../src/app/api/intel/ask/route.ts) and [digest](../../src/app/api/intel/digest/route.ts) each allow 20. [Session](../../src/app/api/intel/session/route.ts) uses 30 normally or six on refresh/POST on the same key. News caps results at 100. No equivalent user bucket was found in the news or rotation handlers.
- [Market usage](../../src/lib/market-data/usage.ts) defaults to 200/60/30 requests per minute for Alpaca/Massive/Finnhub with local counters and circuit handling. [Registry](../../src/lib/providers/registry.ts) limits describe configuration. Global enforcement and vendor entitlements remain unverified.
- Refresh defaults are 60 seconds in regular trading, 120 in premarket and after-hours, and 300 otherwise. Quotes can go stale after 180 seconds. [SQL scheduling](../../supabase/migrations/20260823154500_ingest_intel_pg_cron.sql) requests tick every five minutes and intel every fifteen, offset one minute. [Vercel](../../vercel.json) also declares daily jobs. [Scheduled auth](../../src/lib/brokerage/cron-auth.ts) accepts the configured cron secret or a verified Vault token. The five-minute tick alone cannot guarantee a fresh three-minute cache.

### Existing AI paths

| Path | Verified behavior | Implication for research |
| --- | --- | --- |
| [Desk generation](../../src/lib/desk-intel/generate.ts) | Rules compile first. Session briefs stay deterministic. Unknown move narratives skip the model. Other tasks can use [AiOrchestration](../../src/lib/ai/orchestration.ts), configured Vercel AI Gateway, Anthropic, Gemini or test mocks. Desk sets one attempt per provider, 15 seconds per attempt and a 45-second failure cooldown. [Zod schemas](../../src/lib/desk-intel/schemas.ts), [sanitization](../../src/lib/desk-intel/sanitize.ts) and [grounding](../../src/lib/desk-intel/grounding.ts) constrain overlays. | Preserve a deterministic baseline. A valid schema and a real citation ID still leave the question of whether that source supports this claim. Treat retrieved text as untrusted data. |
| [Existing POST /api/intel/research](../../src/app/api/intel/research/route.ts) | Live firm members can read cached reviews. Generation requires admin, eligible holdings, and at most 12 requests per firm per minute. Each batch allows four holdings plus SPY and eight articles. [runResearch](../../src/lib/desk-intel/research-service.ts) reviews articles and searches moves concurrently. [deskProvider](../../src/lib/desk-intel/research-provider.ts) calls OpenAI Responses directly with strict schemas, an 80-second timeout and up to eight web tool calls for move search. It checks source URLs, time window and direct versus peer driver. | This is an existing, user-initiated review feature. Keep its API and cache separate. The [older provider removal](../../supabase/migrations/20260821220000_remove_openai_provider.sql) deleted a configuration row. Direct calls remain here and in [sector discovery](../../src/lib/dashboard/sector-discovery.ts). |
| [Brief cache](../../src/lib/desk-intel/brief-cache.ts) and [review store](../../src/lib/desk-intel/research-store.ts) | Rules/model freshness is 45 seconds/one hour for ordinary briefs. Review claims use article URL or ticker/session phase, a three-minute lease and the firm/kind/subject/evidence hash unique key. Development can use a local file cache. [Usage logging](../../src/lib/desk-intel/store.ts) writes tokens, latency and metadata to `ai_usage_events` when configured. | Claims offer a duplicate-work pattern. Caches and usage logs do not preserve the full input, original thesis, rejected runs or subsequent outcomes. |

### Other candidate inputs for later sessions

- [Market Pulse](../../src/lib/market-data/market-pulse.ts) computes a regime and drivers from a fixed set of proxies. [Pulse history](../../src/lib/market-data/pulse-history.ts) reconstructs points from bars. Label reconstructions explicitly.
- [FedWatch](../../src/lib/market-data/fedwatch/service.ts) uses New York Fed target context, optional official CME data, or delayed Yahoo ZQ futures and CME settlements. Preserve source, delay, `asOf`, `quoteAsOf` and missingness.
- [Desk calendar](../../src/lib/market-data/catalyst-calendar-load.ts) combines Forex Factory, stored events and optional Finnhub. Desk selects up to 12 events from two hours before to 48 hours ahead. [Catalyst Radar](../../src/lib/market-data/catalyst-week.ts) adds official schedules and Nasdaq prints, reporting partial loads. [FRED](../../src/lib/providers/fred/macro.ts) is a separate macro adapter. Historical revisions still need to be dated.

## Session 3 shared state and integration boundary

The [research library](../../src/lib/research-engine/) runs in Node without Next.js request state. The CLI and tests are its only callers. Keep future privileged adapters on the server and separate from delivery. Forecasts, benchmarks, persistent run IDs and source version history remain future work.

| Channel | Writer | Contents |
| --- | --- | --- |
| `symbol`, `cutoff` | Caller | Fictional ticker and fixed UTC time |
| `snapshot` | LoadSnapshot | Read-only previous close, latest price and article, each nullable |
| `quant` | Quant | Observed return and ordered price IDs, or null observation |
| `catalyst` | Catalyst | Contract award and article ID, or null candidate |
| `researchAttempts`, `maxResearchAttempts` | LoadSnapshot, then FollowUp updates attempts only | Start at 0 of 1. Only a search spends the attempt |
| `researchDecision` | Supervisor | `follow_up` or `synthesize`, read by the router |
| `missingEvidence` | Supervisor | `prices`, `news` or null when a match exists |
| `followUpFindings` | LoadSnapshot, then FollowUp | Initially empty. Separate read-only, validated articles with unique IDs |
| `terminationReason` | Supervisor | Null while searching, then `snapshot_match`, `follow_up_match`, `missing_prices` or `budget_exhausted` |
| `hypothesis` | Synthesis | Observation, candidate, possible reaction and explicit unknown cause |
| `verdict` | Verify | Supported, unresolved or rejected, with reason and checked IDs |

**Why split outputs?** Quant and Catalyst write separate channels in parallel. Sequential updates replace a channel's previous value. The two visits to Supervisor can therefore change the decision without a reducer. With at most one lookup, FollowUp can replace the initial empty findings array. The snapshot and original specialist results remain intact.

**Session 4 handoff.** The policy in `supervise` and the mapping in `routeResearch` are separate. A future mock-backed model can propose an approved lookup, a hypothesis, a missing fact or abstention. Validate the proposal with Zod, then have application code enforce the tool list, permissions, original cutoff, remaining budget and stopping rules. Any extra request must draw from the same invocation's budget. Keep deterministic verification of citation roles and claim support. A match ends the search even when the measured return is negative and the verdict remains unresolved. No model interface or calls are part of Session 3.

**What is missing before historical evaluation.** Capture eligible versions, contemporaneous membership and the eligible universe, including omitted candidates. Keep immutable, idempotent runs with cutoff, input IDs, model and prompt versions, costs, duration, rejected and inconclusive results. Append outcomes separately by horizon and benchmark. Compare unsupported claims, missed evidence, latency and cost against a single-model baseline on the same inputs. Separate repeatable signals from one-off events. No such end-to-end ledger was found.

## Read and verify

The checkout uses npm, [strict TypeScript](../../tsconfig.json) and [Vitest in Node](../../vitest.config.mts) with `@/` resolving to `src/`. Session 3 used Node 24.17.0, Next.js 16.3.0, TypeScript 5.9.3, Vitest 4.1.10 and tsx 4.23.12. LangGraph 1.8.1 and Core 1.3.7 share the existing Zod 4.4.3. The [Graph API overview](https://docs.langchain.com/oss/javascript/langgraph/graph-api) explains steps, state and reducers.

Start with [attribution tests](../../src/lib/intelligence/attribution.test.ts), [book-alert tests](../../src/lib/desk-intel/book-alerts.test.ts) and [rotation tests](../../src/lib/market-data/rotation.test.ts). Then inspect [model fallback](../../src/lib/desk-intel/generate.test.ts), [admin review permissions](../../src/app/api/intel/research/route.test.ts), [review caching](../../src/lib/desk-intel/research.test.ts) and [rotation UI](../../src/components/dashboard/MarketRotation.test.tsx). The missing integration proof is a slow or failed research source leaving notification behavior and latency unchanged.

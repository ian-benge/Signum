# Research Engine handoff

## Session 5A.4 · December 19, 2026

**Contemporary external inference succeeded for NVDA and AAPL against SPY.** Both rich-context runs used GPT-6.3 Astra on released Massive Stocks Basic daily aggregates. Each series covered 40 consecutive sessions from October 23 through the December 18 regular close. Receipt was shortly after 06:09 UTC on December 19. Market publication timestamps were unavailable. No fallback, archive, live quote, news or catalyst was used.

Each completed run checked 80 source bars and 19 measurements. A separate calculation using three fresh Massive reads matched all 38 measurements across the pair of runs. Only 16 measurements per issuer went to OpenAI. Dollar change, the dollar moving average and volume stayed local. Two volume ratios were withheld because only ten comparable sessions had elapsed since the [December 7 coverage change](https://massive.com/knowledge-base/article/how-does-massive-create-the-open-high-low-close-volume-aggregate-bars). Both hypotheses passed observation and citation checks and still require human review. The initial assessment and synthesis disagreed on direction for each issuer. No prediction has been tested against subsequent prices.

| Run | Autonomous reads in order | Input / output tokens | Elapsed | Estimated USD |
| --- | --- | ---: | ---: | ---: |
| NVDA, rejected synthesis | `inspectTrendStructure`, `analyzeVolatilityRegime`, `compareBenchmarkPerformance` | 14,940 / 3,409 | 50.228 s | 0.255880 |
| AAPL, matched observations | `compareBenchmarkPerformance`, `analyzeVolatilityRegime`, `inspectTrendStructure` | 15,303 / 776 | 18.762 s | 0.153464 |
| NVDA, matched observations | `analyzeVolatilityRegime`, `inspectTrendStructure`, `compareBenchmarkPerformance` | 14,810 / 780 | 20.197 s | 0.149680 |

The first NVDA synthesis consumed its full 3,000-token allowance without a valid response. The EOD route now asks for concise prose and allows 4,096 output tokens and 85 seconds per turn. A fresh invocation passed. All 15 generations together used 45,053 input and 4,965 output tokens. Estimated cost was **$0.559024 of $5** at [standard rates](https://developers.openai.com/api/docs/models/gpt-6.3-astra). This estimate includes the rejected attempt. The two successful runs overlapped.

The [review](DESIGN.md#scope-of-the-review) was specific to the subscriber, the dedicated OpenAI project and the two endpoints. The temporary credential bindings were removed after validation. No account-specific permission ships with this change. The personal CLI requires a new valid binding and a spending opt-in before another paid run. Production, shared and other provider permissions remain unchanged. There is no deployment or Session 5B work.

### Final audit

**The implied SPY volatility discrepancy is explained.** Both stocks used the same 22 closes from November 18 to December 18, producing 21 paired returns. The beta identity requires a consistent return basis. Displayed annualized volatility uses log returns, while beta and Pearson correlation use simple returns. Independent pairwise covariance and raw-moment calculations recovered identical SPY risk from both issuers on each consistent basis. No change to the production arithmetic was warranted. [Definitions and tests](DESIGN.md#quantitative-consistency) explain the distinction.

The independent reviewer found a large NVDA observation that strongly influences the short sample. The adjusted and unadjusted closes agreed, no observations were missing, and a separate IEX read corroborated the direction of every daily move in all three series. This supports the observation without establishing an official closing print. Exact values, per-session returns and deletion sensitivity stay in the two private local reports. The temporary audit dataset was removed.

**These forecasts cannot be scored as trading performance.** The reference is the December 18 regular close at 21:00 UTC. The original run recorded these clocks, all on December 19 in UTC.

| Issuer | Last required receipt | Evidence cutoff | Local report created by |
| --- | --- | --- | --- |
| AAPL | 06:09:17.532 | 06:09:17.533 | 06:09:35.863 |
| NVDA | 06:09:21.139 | 06:09:21.140 | 06:09:40.994 |

Exact generation timestamps were not recorded in version 1. Each response was generated after cutoff and by creation of its private report. Under the next-regular-open convention the earliest eligible execution would be December 21 at 14:30 UTC. There is no simulated fill. The fifth scheduled close is December 28 at 21:00 UTC, including the shortened December 24 session and excluding the December 25 holiday. See [forecast clocks](DESIGN.md#forecast-clocks-and-execution).

**The two agents disagreed on both forecasts.** The original synthesis wording could reward contrarian answers. The evidence selector and schema had no positive-return filter or bullish worked example. The [prompt review](DESIGN.md#direction-and-disagreement) records the competing readings. Version 2 keeps independent assessments, alternatives, final predictions, timestamps and explicit abstentions. The earlier successful live runs used version 1. The final review used offline provider simulations plus free market reads and an OpenAI project metadata check. No additional paid inference was made.

The final regression run passed all 1,558 tests in 271 files. The production build, TypeScript, repository-wide lint, changed TypeScript formatting and whitespace checks passed. The real interactive CLI resolved the intended project and was cancelled before inference. The automated tests used simulated HTTP and terminal confirmation to exercise the full version 2 flow, including expiry between counting and generation, independent stances and private report creation.

### Repeat and hand off

Use [the PowerShell setup, confirmation and cleanup procedure](DESIGN.md#repeat-a-personal-massive-eod-run). Run `npm.cmd run research:demo -- --personal-eod NVDA` or substitute `AAPL`. A single interactive confirmation grants only the selected issuer and SPY. The binding expires on exit or after ten minutes. The terminal prints the private report filename. No repository edit, stored approval or new implementation session is needed.

For a free local measurement check, run `npm.cmd run research:demo -- --market --symbol NVDA --provider massive --observations`. For an offline exercise, run `npm.cmd test -- scripts/research-personal.test.ts`. Follow the expiration case from a successful token count to a denied generation.

**Session 5B remains on hold.** Preserve the original observations, forecast reference and distinct role outputs. Future work should evaluate predeclared horizons separately from any simulated execution and test direction frequencies on a balanced, out-of-sample set. No backtesting, order placement or production permission changes were introduced.

## Historical handoff · Session 5A.3

The following results and pending items describe the earlier milestone. Session 5A.4 supersedes its pending current Massive validation.

**December 18, 2026 · `feat/research-engine` · Session 5A.3 approved as a historical research milestone.** The feature branch includes Session 5A.2 and the 5A.3 application recovery and historical research workflow. The reference commit for the regression comparison is `7c476fc`.

**Hosted quantitative inference succeeded on real historical US stock and ETF data.** The [completion report](SESSION_5A_3.md) records the sources, actual hypotheses, independent review, cost ledger and commands. Read the [current design](DESIGN.md#research-data-flow) before older session notes.

| Check | Result |
| --- | --- |
| Open archive → OpenAI | Pinned CC0 files, 43 daily sessions per symbol through November 10, 2017. Two NVDA runs and one AAPL run against SPY. Each checked 86 bars and 21 measurements. All three hypotheses matched citations and require human review. The NVDA forecasts disagreed. No fresh market opportunity or verified cause is implied. |
| Current account data | Live Massive EOD and Alpaca IEX each returned 40 daily NVDA and 40 SPY bars. Verified 19 and 21 measurements respectively. No external model calls on either account feed. |
| Current account data → OpenAI | **Pending.** Both counting and generation require matching account and processor grants. The [Massive setup and future smoke command](SESSION_5A_3.md#19-what-remains) describe the existing gate. |
| Application recovery | Real handlers and rendered React components with controlled providers. Admin produced 6 fresh reviews in 2 batches, then 6 cached. Desk dispatched 5 eligible editorial or query requests, reports applied 3 stages, discovery recognized all 31 seeded company groups. Risk items stayed deterministic. No paid live application test. |
| Evaluation and spending | Luna scored 10/10 on a separate fictional rubric. Estimated $0.480882 of $5 across 18 generation calls, including an earlier unscored response. There is no persistent session budget across CLI invocations. |
| Checks | 1,530 tests passed in 269 files. TypeScript, ESLint, changed TypeScript formatting and whitespace checks passed. Independent reviewer signed off on the fixes. |

### Smallest demonstration

```powershell
npm.cmd run research:demo -- --market --symbol NVDA --provider kaggle --observations
```

This free check retrieved the pinned files, verified 107 IDs and showed 18 ratios, percentages or index measurements in about one second. For hosted runs see [PowerShell demonstrations](SESSION_5A_3.md#18-powershell-demonstrations). They require the dedicated research key, local development and the shell-only billing opt-in. Keep tracing off.

### Resume here

Trace [the recommended reading path](SESSION_5A_3.md#17-recommended-reading-order) and the missing-SPY exercise. [The remaining steps](SESSION_5A_3.md#19-what-remains) also cover optional application editorial credentials. Session 5B remains on hold.

<details>
<summary>Prior 5A.2 handoff, retained for comparison only. The following open task was superseded by 5A.3.</summary>

**December 18, 2026 · `feat/research-engine` · Session 5A.2 at the time of handoff**

Sessions 5A and 5A.1 are complete at `7c476fc`. The 5A.2 changes are uncommitted. No push, deployment, account change or Session 5B work. Read [the guide](SIGNUM_CODEX_GUIDE.md) and the [current design and diagram](DESIGN.md#where-the-evidence-goes) before resuming.

## Milestones

| Check | Result |
| --- | --- |
| Central permissions | Implemented. Local, personal, shared, historical, redistribution and tracing uses are distinct. No real external grant is installed. |
| Existing AI integrations | Reviewed OpenAI, Anthropic, Gemini and Vercel AI Gateway. Mixed Desk and report prompts fall back to deterministic output. Admin research can reuse saved results. Company scans use public taxonomy labels only. |
| Provider independence | Verified offline with Massive alone, Alpaca, fallback and restricted dependencies through the same graph. |
| Live Alpaca | NVDA, AAPL, JPM and XOM with SPY passed local verification on IEX. Each produced 11 measurements and 55 checked IDs. |
| Live Alpaca → OpenAI | **Blocked.** NVDA with `--live --summary` exited 1 after local verification. Unverified provider rights, acknowledgement off, empty authorized context, zero counts and generations. |
| Independent verification | TypeScript verified the local measurements. A separate Astra Extra High reviewer tested 220 cases and identified issues addressed in the diff. No real-market model claim was available to review. |
| Production restrictions | Preserved. No expanded shared scope, spending limit, archive or delivery permission. Prior caches, archives and viewer controls are unchanged. |

**Separate paid checks.** Real OpenAI processed only fictional inputs. Luna requested history then abstained. Astra's market-format result was rejected for `unsupported_catalyst`. No repeated generation after either verdict. Estimated **$0.028844 of $5**, 3,325 input and 617 output tokens. See [timings and examples](DESIGN.md#what-ran-on-december-18).

## Reproduce and inspect

```powershell
npm.cmd run research:demo -- --market --symbol NVDA --observations
npm.cmd test -- scripts/research-market.test.ts -t "checks both OpenAI requests" --maxWorkers=1
```

The first reads live data and displays only local ratios and their windows. The NVDA check returned eight finite values, 55 checked IDs and zero model calls. Keep the output private. The second uses simulated rights and stubbed HTTP. The full run `npm.cmd test -- --maxWorkers=4` passed 1,452 tests in 266 files. TypeScript, ESLint, changed TypeScript formatting and Git whitespace checks passed.

Start with [research-market.ts](../../scripts/research-market.ts) → [evidence-policy.ts](../../src/lib/ai/evidence-policy.ts) → [market.ts](../../src/lib/research-engine/market.ts) → [harness.ts](../../src/lib/research-engine/harness.ts) → [openai.ts](../../src/lib/research-engine/openai.ts) → [verify.ts](../../src/lib/research-engine/verify.ts). Follow the [exercise](DESIGN.md#reading-order-and-exercise) to see why a restricted SPY row removes the spread from both HTTP bodies.

## Former 5A.2 next task

Resolve the **account-specific contractual question** in the [unsent Alpaca request](DESIGN.md#personal-use-evidence-and-the-remaining-decision). Identify which agreement applies and whether the precise issuer and SPY derivatives can reach both OpenAI endpoints under actual retention terms for private solo use. Credentials and an operator acknowledgement cannot establish this. Network access worked under approved execution.

If confirmed, use only the documented subset, bind the reviewed grants to the actual credentials, keep `single_user_development` and rerun a single authorized live NVDA inference. Acceptance requires actual bars, an authorized payload, real count and generation, and a separately verified outcome. Record abstention or rejection honestly. Keep Session 5B on hold.

</details>

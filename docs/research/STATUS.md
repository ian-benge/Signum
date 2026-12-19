# Research Engine handoff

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

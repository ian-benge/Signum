# Research Engine handoff

**Sessions 5A and 5A.1 complete · December 18, 2026 · `feat/research-engine`**

This checkpoint combines Sessions 5A and 5A.1 on top of `1c949caa3e18de55a434267fc0e1de2cb79159dd` (Session 4.5). Recheck Git status before resuming. Read the root AGENTS.md, [build guide](SIGNUM_CODEX_GUIDE.md), [permissions review](DESIGN.md#session-5a1--market-permissions-and-external-ai) and [5A architecture and traces](DESIGN.md#session-5a--real-market-evidence). No dependency, lockfile, database, dashboard, broker, scheduling or alert delivery changes. The research entry points remain development scripts and tests. Session 5B has not started.

## Session 5A.1 decision

**Keep external market processing closed.** The local settings select Alpaca IEX without fallback, `single_user_development` and acknowledgement off. Signum allows local calculations. The actual account plan and signed terms were not inspected. Public terms support personal research and show specific AI integrations. They leave custom hosted inference, retained output and a private group unresolved. A subscription upgrade, operator acknowledgement or transformation into ratios cannot independently settle those rights.

- Three read-only Astra investigations covered licensing history, official public agreements and the existing model paths. See the [nine-use matrix](DESIGN.md#permission-matrix), [sources](DESIGN.md#public-sources-and-how-they-apply), [alternatives and costs](DESIGN.md#options-and-published-prices) and [unsent support draft](DESIGN.md#draft-for-alpaca-support).
- [market-policy.ts](../../src/lib/research-engine/market-policy.ts) holds an empty list of reviewed OpenAI grants. [market.ts](../../src/lib/research-engine/market.ts) requires confirmation for every included source in addition to scope, acknowledgement, batch and row checks. [research-market.ts](../../scripts/research-market.ts) reports `aiBlockReason`. There is no live override or subscription change.
- [harness.ts](../../src/lib/research-engine/harness.ts), [model.ts](../../src/lib/research-engine/model.ts) and [claims.ts](../../src/lib/research-engine/claims.ts) use the v2 projection. Eight candidate metrics are eligible for simulation. Share counts, dollar changes and dollar SMA stay local. Quant and independent verification still cover all 11. A test-only simulated approval covers both HTTP payloads, output validation and abstention.
- **Separate deployment risk.** [Legacy AI and storage paths](DESIGN.md#other-ai-and-storage-paths) can expose prices or derived information before equivalent permission checks. Source review cannot establish historical transfers. No production logs or private records were accessed. The 5A.1 gate applies only to the Research Engine. Keep unconfirmed data away from those other jobs pending a separate review of routing, provenance, retention and viewer rights.
- **Offline checks.** 232 tests passed in 10 focused files and 1,426 in 265 repository files. TypeScript, scoped and repository ESLint, scoped Prettier and Git whitespace checks passed. Fictional follow-up yielded `review_required` with matched observations. Fictional abstention yielded `abstained`. No live calls to market or model providers in 5A.1. Zero live tokens and **$0 of the $5 testing allowance**. Public documentation was retrieved. No email was sent.

## Run it

```powershell
npm.cmd run research:demo -- --market --symbol NVDA --summary
npm.cmd run research:demo -- --model-follow-up
npm.cmd run research:demo -- --model-abstain
```

The first command reads live data without a model. Omit `--summary` only for local inspection of prices and observation details. Use an existing authorized provider in the shell or ignored `.env.development.local`. The last two commands use only the original fictional QFLX examples. For an offline check of the new boundary, run `npm.cmd test -- scripts/research-market.test.ts src/lib/research-engine/market.test.ts src/lib/research-engine/market-quant.test.ts --maxWorkers=2`. Do not enable a wider license to test model input.

## Reading order and changed files

Paths under `src/lib/research-engine/` unless noted. Each row follows the flow of evidence.

| Open | Responsibility |
| --- | --- |
| `scripts/research-demo.ts`, `scripts/research-env.ts`, `scripts/research-market.ts`, `scripts/research-validation.ts` | Isolate scenarios, load only requested settings, suppress tracing, execute the development demo and reuse the verified preview. |
| `market-source.ts`, `src/lib/market-data/router.ts`, `src/lib/market-data/schemas.ts` | Request bars through the existing router with optional injected transport, adjusted regular-only requests, cancellation, usage accounting, fallback and post-response timestamps. |
| `src/lib/providers/alpaca/market-data.ts`, `src/lib/providers/massive/{market-data,normalize}.ts` | Reject contradictory symbol echoes. Validate Massive timestamps and adjustment confirmation. Existing requests continue to include extended hours by default. |
| `market.ts` | Normalize and freeze instrument identity, OHLCV, feed, adjustment, limitations, rights, market and receipt clocks. Select completed regular intervals and prevent replay at another cutoff. |
| `market-policy.ts` | Require reviewed OpenAI processing rights for each source and limit the context to eight candidate measurement kinds. There are no active grants. |
| `graph.ts`, `state.ts`, `nodes.ts`, `trace.ts` | Share the graph with the synthetic path. Bind the capture to one run, join Quant and Catalyst and project trace metadata. Market inputs have no fixture tool path. |
| `market-quant.ts` | Derive up to 11 individually cited, dated measurements. Annualized volatility requires all 21 daily log returns. |
| `harness.ts`, `model.ts`, `claims.ts` | Check rights and evidence before preflight, offer Synthesis no tools, project six-decimal measurement tuples, validate exact citations and allow abstention. |
| `market-verification.ts`, `verify.ts` | Independently reconstruct Quant's results from the capture, check all lineage and preserve a separate model review. |
| `market.test.ts`, `market-source.test.ts`, `market-quant.test.ts`, `scripts/research-{demo,market}.test.ts` | Simulated batches, fallback, quota, time, permissions, concurrent graph runs, tampering, model compatibility and child-process CLI tests with stubbed HTTP. |
| `docs/research/{DESIGN,STATUS}.md` | Architecture, evidence and measurement examples, verified traces, limits and next acceptance test. |

## Session 5A results before the permissions review

- **Live Alpaca IEX, closed session.** NVDA, AAPL, JPM and XOM each verified 11 measurements from 22 daily issuer bars plus 22 SPY bars. SPY verified nine from 22 bars and skipped self-comparison. Total elapsed times were 752, 690, 531, 576 and 654 ms respectively. A post-review NVDA rerun verified the same counts in 836 ms including 642 ms for capture. [Timestamps and execution path](DESIGN.md#live-and-offline-validation) are retained without licensed prices. Each ended `verified_market_observations` with unresolved cause and no model call.
- **Models.** The configured solo license permits local calculations and excludes AI input. Paid market mode requires a dedicated key, shell opt-in, CLI opt-in, acknowledged permitted scope and per-source permission. There is no real-market forecast. Automatic approval review blocked a separate paid QFLX request to OpenAI before launch because it could not confirm the payload, destination and charge authorization. No preflight, generation, token or spend occurred. **Estimated $0 of the session's $5**. The prior session's $0.1669566 remains separate. Do not carry spending authorization into a later session.
- **Offline.** `--existing` was supported. `--no-news` and `--missing-prices` stayed unresolved. `--model-follow-up` requested one fixture search, assessed the result and proposed a hypothesis requiring review, with 1,941 estimated mock input and 311 output tokens. `--model-abstain` abstained. The [market-shaped simulated proposal](DESIGN.md#a-reproducible-example) is independently checked. Tests stubbed the paid HTTP path. No real intraday or Massive validation was performed.
- **Review.** A separate Astra reviewer reproduced three failures. Pre-close or delayed candles could slip in, failed primary requests and concurrent quota reservations were miscounted, and tracing enabled after compilation could expose a snapshot. Checks now cover both retrieval clocks and feed delay, reserve and count each actual transport attempt, and block ambient tracing at construction and invocation. The reviewer independently reran all three reproductions and 67 relevant tests successfully. No outstanding material findings.

## Reproduce the checks

```powershell
npm.cmd test -- src/lib/research-engine scripts/research-demo.test.ts scripts/research-market.test.ts --maxWorkers=3
npm.cmd test -- --maxWorkers=4
npm.cmd run typecheck
.\node_modules\.bin\eslint.cmd src/lib/research-engine "scripts/research-*.ts" src/lib/market-data/router.ts src/lib/market-data/schemas.ts src/lib/providers/alpaca/market-data.ts src/lib/providers/massive/market-data.ts src/lib/providers/massive/normalize.ts
npm.cmd run lint
.\node_modules\.bin\prettier.cmd --check --print-width 100 "src/lib/research-engine/{market*,claims,graph,harness,model,nodes,state,trace,verify}.ts" "scripts/research-*.ts"
git diff --check
```

The prior 5A baseline was 227 focused and 1,421 repository tests. CLI test files allow the child process's existing 20-second deadline to fire first. Production and graph timeouts are unchanged. The latest 5A.1 results appear above.

## Limits and next single task

The latest mark is a completed regular bar. Quote snapshots lack a reliable trade clock and prior-close date. IEX volume has single-venue coverage. Current receipts cannot establish original publication or historical availability. A missing scheduled bar ends contiguous coverage. The static trading calendar covers 2024–2027. There is no corporate-action version history, total-return series, historical universe, strict replay, output store or cross-process quota ledger.

**Pending permission decision.** Obtain a written answer for the specific account, user group, indicators, storage and processors before enabling external market inference. If personal use alone is authorized, implement a narrow personal permission bound to that account. Preserve the solo display and archive limits. Verify the authorization expires or can be revoked, each destination is covered, and a different account or fallback cannot inherit it.

**Session 5B, only when requested.** Add one authorized, independent, read-only company news or SEC evidence reader. Preserve issuer identity, original source/version ID, publication, first Signum receipt and per-use permissions. Accept only relevant versions knowable by the same cutoff, treat source text as untrusted, and keep market-only success possible on timeout or absence. Keep the shared lookup limit at one. Compare a two-read design only once both roles have useful authorized readers.

**Acceptance.** Demonstrate a sanitized market-plus-catalyst run with verified citations. Prove that future, unknown-availability, revised, irrelevant, unauthorized and injected items cannot become supported claims or leak to a model. Prove that no fixture enters a real run and that slow or failed retrieval cannot affect delivery. Keep macro, rotation, persistence and strategy evaluation outside 5B.

**Exercise.** In [market.test.ts](../../src/lib/research-engine/market.test.ts), find the SPY fallback grant test. Predict which local observations survive and whether token counting can run if the issuer comes from an approved feed and SPY comes from an unapproved one. Trace the decision through `captureMarket`, `createMarketResearchGraph` and `consult`.

# Research Engine handoff

**Session 3 complete · 2026-12-18 · `feat/research-engine`**

Started with a clean tree at `aa8ac53`. No dependency changes. Before resuming, check the branch, working tree and applicable AGENTS.md files. Read the [build guide](SIGNUM_CODEX_GUIDE.md) and [design](DESIGN.md) alongside this handoff.

## What runs

Start with [graph.ts](../../src/lib/research-engine/graph.ts), the [diagram](DESIGN.md#signum-research-engine) and the [commands and traces](DESIGN.md#run-the-offline-graph). [state.ts](../../src/lib/research-engine/state.ts) defines the channels and [fixture.ts](../../src/lib/research-engine/fixture.ts) supplies two fictional news sources. In [nodes.ts](../../src/lib/research-engine/nodes.ts), Quant and Catalyst run in parallel. Supervisor waits for both, then decides whether to look for missing news. Missing prices skip the lookup. The router selects exactly one successor, FollowUp or Synthesis.

[follow-up.ts](../../src/lib/research-engine/follow-up.ts) spends the sole attempt even on an empty result and returns to Supervisor. [evidence.ts](../../src/lib/research-engine/evidence.ts) checks the original cutoff and price window. Findings stay separate from the frozen snapshot. [verify.ts](../../src/lib/research-engine/verify.ts) independently checks all accepted evidence after one Synthesis. [trace.ts](../../src/lib/research-engine/trace.ts) restricts [CLI](../../scripts/research-demo.ts) output to node, IDs and status.

## Verified locally

```powershell
npm.cmd run research:demo
npm.cmd run research:demo -- --follow-up
npm.cmd run research:demo -- --no-news
npm.cmd run research:demo -- --late
npm.cmd run research:demo -- --unknown
npm.cmd run research:demo -- --missing-prices
npm.cmd test -- src/lib/research-engine
npm.cmd run typecheck
.\node_modules\.bin\eslint.cmd src/lib/research-engine scripts/research-demo.ts
npm.cmd run lint
npm.cmd test -- attribution.test.ts book-alerts.test.ts rotation.test.ts
npm.cmd test -- src/lib/desk-intel src/lib/intelligence src/lib/market-data/rotation.test.ts src/components/dashboard/MarketRotation.test.tsx src/app/api/intel/research/route.test.ts src/app/api/news/route.test.ts src/lib/positions/alerts.test.ts src/lib/positions/service.test.ts src/lib/market-data/persist-latest.test.ts
```

- All six demos terminated. The default and follow-up cases supported a possible reaction. Empty, late and unknown results preserved +4% with an unresolved cause. Missing prices produced a null observation and zero searches.
- All 46 [graph tests](../../src/lib/research-engine/graph.test.ts) passed, including both specialist completion orders, bounded routing, concurrent invocations at different cutoffs, and rejection of invalid or forged evidence. TypeScript, scoped ESLint and repository lint passed.
- Focused regressions passed 18 tests in four files. Broader regressions passed 159 tests in 32 files. These sets overlap.
- Only synthetic fixtures were exercised by the research graph. No live feeds, models, storage, deployment or delivery latency tests. Historical news versions, bar receipt times and basket membership remain gaps. No UI, API, alert or database changes.

## Next single task · Session 4 only when requested

Introduce an injectable model interface with a mock provider by default. Allow Catalyst to propose an approved read-only lookup and Synthesis to propose a hypothesis, request a specific fact within the same budget or abstain. Separate observations, inferences, counterevidence and invalidation conditions. Keep cutoff, tool permissions, budget and final verification in application code.

**Acceptance** — Test mocked tool calls, malformed structured output, irrelevant citations and abstention. Validate both evidence IDs and claim support. Document model configuration and an optional budgeted synthetic smoke test. Preserve the offline baseline.

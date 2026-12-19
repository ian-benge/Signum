# Research Engine handoff

**Session 2 complete · 2026-12-18 · `feat/research-engine`**

Started at `1068d92` with untracked Session 1 DESIGN.md and STATUS.md. Updated both in place. Read [SIGNUM_CODEX_GUIDE.md](SIGNUM_CODEX_GUIDE.md), [DESIGN.md](DESIGN.md) and this file together. Recheck branch, working tree and applicable AGENTS.md files before resuming.

## What runs

Start with [graph.ts](../../src/lib/research-engine/graph.ts) and the [diagram and walkthrough](DESIGN.md#run-and-read-the-first-graph). [state.ts](../../src/lib/research-engine/state.ts) defines Zod channels. [fixture.ts](../../src/lib/research-engine/fixture.ts) supplies fictional QFLX. [nodes.ts](../../src/lib/research-engine/nodes.ts) filters by symbol, event time and first availability, then produces separate Quant and Catalyst updates. One array edge waits for both before Synthesis. [verify.ts](../../src/lib/research-engine/verify.ts) checks claims against the frozen snapshot. Only [the CLI](../../scripts/research-demo.ts) and [tests](../../src/lib/research-engine/graph.test.ts) call the graph. [Traces](../../src/lib/research-engine/trace.ts) expose only node, IDs and status.

At 14:35 UTC, both demos observe +4%. The contract article supports a possible positive reaction. With no article the explanation stays unresolved. Neither run establishes causality. An unavailable return is null and a measured flat return is zero.

[package.json](../../package.json) and [package-lock.json](../../package-lock.json) add LangGraph 1.8.1 and Core 1.3.7 with existing Zod 4.4.3. npm 12 refused an existing Tailwind registry tarball during dry run. Node's bundled npm 11.13.0 installed the packages with lifecycle scripts disabled. No existing package versions changed.

## Verified locally

From the repository root with dependencies installed, the demos and graph tests run offline.

```powershell
npm.cmd run research:demo
npm.cmd run research:demo -- --no-news
npm.cmd test -- src/lib/research-engine
npm.cmd run typecheck
.\node_modules\.bin\eslint.cmd src/lib/research-engine scripts/research-demo.ts
npm.cmd test -- attribution.test.ts book-alerts.test.ts rotation.test.ts
npm.cmd test -- src/lib/desk-intel src/lib/intelligence src/lib/market-data/rotation.test.ts src/components/dashboard/MarketRotation.test.tsx src/app/api/intel/research/route.test.ts src/app/api/news/route.test.ts src/lib/positions/alerts.test.ts src/lib/positions/service.test.ts src/lib/market-data/persist-latest.test.ts
```

- Demos ended in `supported` and `unresolved`. All 21 graph tests passed in one file, including both controlled completion orders and rejection of a fabricated return. TypeScript and scoped ESLint passed.
- Focused regressions passed 18 tests in four files. The broader baseline passed 159 tests in 32 files. These sets overlap.
- No UI, database, notification, cron or existing Desk review changes. No live feeds, model calls, delivery latency or deployment checks. News upserts can replace versions and retrieval times. Rotation still lacks historical membership and bar receipt times.

## Next single task · Session 3 only when requested

Add a supervisor that permits at most one fake read-only follow-up when evidence is missing. Keep publication and first availability separate and reuse the original cutoff. Return to verification or finish unresolved. Keep research outside alerts and dashboard requests.

**Acceptance** — Test an immediate match, a match after follow-up, an empty result and a late article. Assert the attempt bound and terminal trace on every path. Defer models, live sources and storage.

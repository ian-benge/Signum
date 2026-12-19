# Research Engine handoff

**Session 4.5 complete · 2026-12-18 · `feat/research-engine`**

Sessions 4 and 4.5 build on the Session 3 checkpoint `eb8e6f5` without dependency changes. Before resuming, check the branch and working tree, then read the [build guide](SIGNUM_CODEX_GUIDE.md), [design](DESIGN.md) and applicable AGENTS.md files.

## Start here

```powershell
npm.cmd run research:demo -- --model-follow-up
npm.cmd run research:demo -- --check-env
```

Both commands run without paid requests. The first uses a scripted Catalyst, performs one local `searchNews` read, revisits Catalyst, runs SynthesisModel and ends at `Verify → review_required` with `close-1`, `price-1` and `news-2`. The second reports only whether a dedicated key is available.

## What changed

- [The original rejection](DESIGN.md#why-the-first-luna-run-stopped) occurred in Catalyst's prose check. The original phrase is unknown. [Validation](../../src/lib/research-engine/validation.ts) now distinguishes cited IDs, negated certainty and narrowly defined questions about missing measurements. An invented return, false confirmation or unverified citation still fails. Development diagnostics report a field, rule and bounded excerpt. Ordinary traces exclude prose.
- [Model prompts](../../src/lib/research-engine/model.ts) and [schemas](../../src/lib/research-engine/claims.ts) separate numeric observations, factual claims, economic inference and a structured prediction horizon. The final v3 contract distinguishes a reported award from confirmation. [The harness](../../src/lib/research-engine/harness.ts) checks each turn before reuse. [Verify](../../src/lib/research-engine/verify.ts) independently rechecks the evidence and draft. No prediction is approved automatically.
- [Standalone settings](../../scripts/research-env.ts) load the dedicated credential locally. Git ignores `.env.development.local` under `.gitignore:52`. It is absent from the index and the checked Git history. The local file had no public alias and the literal-key scan found zero matches in 1,114 Git-visible files. Only the opt-in CLI constructs the live adapter outside tests.
- [Live comparison](../../scripts/research-validation.ts) is separate from ordinary runs. The [budget](../../src/lib/research-engine/budget.ts) retains the $0.15 ordinary ceiling. Development comparisons allow $0.50 per invocation, no retries and four invocations per batch. The ledger is local to one process. Any new paid session needs its own authorization.

## Paid validation on synthetic evidence

[Results, sanitized responses and individual traces](DESIGN.md#live-results-on-synthetic-evidence) cover two paired batches. The second tested the explicit report contract after the first exposed an ambiguous null value. Eight invocations used 21 preflights and 21 generations, 20,747 input and 4,347 output tokens, 84.800 seconds of graph time and an estimated **$0.1669566 of $5**. Five runs needed review and three abstained. Zero retries. The earlier user-run smoke is excluded.

Astra gave more directly testable invalidation criteria. Luna was less expensive and abstained more often. The v3 Luna run that used its only lookup on additional news lacked a sector comparison. [Keep the default at one shared read](DESIGN.md#lookup-allocation) and evaluate separate role caps under a shared budget before widening it. The small sample cannot establish model superiority or forecast accuracy. Only fixture tags and typed evidence were checked. Free-form reasoning needs review.

## Offline checks

```powershell
npm.cmd test -- scripts/research-demo.test.ts src/lib/research-engine
npm.cmd test -- --maxWorkers=4
npm.cmd run typecheck
.\node_modules\.bin\eslint.cmd src/lib/research-engine "scripts/research-*.ts"
npm.cmd run lint
.\node_modules\.bin\prettier.cmd --check --print-width 100 "src/lib/research-engine/{agents.test,budget,budget.test,claims,evidence,graph,harness,model,openai,openai.test,state,tools,trace,validation,validation.test,verify}.ts" "scripts/research-*.ts"
git diff --check
```

- 140 tests passed in six focused files, including the 46 unchanged baseline tests. CLI tests replace HTTP with stubs and a temporary credential. [Regression cases](../../src/lib/research-engine/validation.test.ts) replay the historical lookup, reject unsupported prose and check diagnostic privacy.
- The repository suite passed 1,334 tests in 261 files. TypeScript, scoped ESLint, repository lint, scoped Prettier and Git whitespace checks passed. All 16 JSON examples parsed and the local document links resolved.
- Six baseline demos returned two supported and four unresolved results. Two mock proposals needed review and one mock abstained. The mock `--model-follow-up` used three turns, approximately 1,941 input and 311 output tokens and $0. With the shell opt-in disabled, `--live` exited 1 before any request.

No real market feed, portfolio, frontend, alert, order, broker, deployment or persistence changes. Original article versions, historical receipt times and basket membership remain open data gaps.

## Next single task · Session 5 only when requested

Start with one authorized read-only Desk Intelligence input. Keep the adapter independent of request handlers and alert delivery. Preserve visibility, permitted use, dated source versions and explicit gaps. Market Rotation and other specialists remain later Session 5 work.

**Acceptance** — A sanitized snapshot runs through the graph with attributable, cutoff-eligible evidence. A slow or failed source cannot delay the existing notification path.

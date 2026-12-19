# Signum Research Engine | Codex build guide

Use this file in the Signum checkout. Keep each chat focused on one working result. The first few exercises use fictional data and run without market feeds or model credentials.

## Start here

1. Open the Signum repository in VS Code. Check your branch and working tree. Start from a checkpoint of the work you want included. If you have unrelated changes in progress, keep them separate. A suggested feature branch is `feat/research-engine`.
2. Save this guide under `docs/research/` and open it in the editor. Use the actual file path in your prompt if you place it elsewhere.
3. In a new Codex extension chat, say the following.

> Read docs/research/SIGNUM_CODEX_GUIDE.md. Do Session 1 only. Inspect this checkout and follow its existing instructions. Teach me as we go. End with the specific files I should open, the design decision I need to understand, and a question for me to answer.

4. Review the diff, run the check yourself when applicable, and commit the intended changes after each milestone. Use a fresh chat for the next milestone. Keep debugging the same failing check in its original chat.

## How to resume in a fresh chat

> Read docs/research/SIGNUM_CODEX_GUIDE.md, DESIGN.md and STATUS.md in that folder. Check the current branch, working tree and the relevant code. Reconcile any mismatch with the handoff. Do only the next unfinished session. Before editing, give me a brief explanation of what changes and why. Run the checks, update STATUS.md and give me one exercise using the actual files you changed. Stop at the session boundary.

If a milestone grows large, split it at a passing test. Record the remaining work in the handoff. Use the same resumption prompt.

## Instructions for the implementing agent

Keep portfolio visibility, alerts, Desk Intelligence and existing API behavior intact. Isolate research from the alert delivery path. Use synthetic or sanitized fixtures in tests. Preserve existing instructions and uncommitted edits. Keep credentials, raw member information and private holdings out of prompts and traces. Use the repo's package manager, test conventions and server-side boundaries. Confirm relevant package versions before writing graph code. Keep the initial work local and research-only. Leave deployments, order execution and broker connections outside this project phase.

Keep durable conventions in the applicable AGENTS.md and changing progress in STATUS.md. After each session, show the smallest command that demonstrates the change, its actual result, and one code path Ian can trace. For an incomplete session, name the failing check and what remains. Do not advance to the next session automatically.

## Session 1 — Map the existing code

Work on documentation only. Trace a holding's price move through Desk Intelligence and news retrieval. Trace a theme's relative performance through Market Rotation. Identify actual data providers, functions, types, timestamps, permissions, rate limits and tests where available. Distinguish verified capabilities from planned features. Check whether historical availability timestamps exist. Describe any gaps.

Create or update `docs/research/DESIGN.md` with a small diagram, real file paths, the proposed TypeScript module location and a shared state sketch. Create or update `docs/research/STATUS.md` using the template below. Read applicable AGENTS.md files and suggest a short, research-specific pointer if useful. Preserve existing guidance. Leave application code and dependencies unchanged.

**Done when** Ian can point to the two existing data paths and explain where research can read them without delaying an alert.

## Session 2 — Make the first graph run offline

Use LangGraph for TypeScript and the existing test runner. Build the smallest runnable graph using a fictional symbol, one fixed observation time, a synthetic price move and a news fixture. Make the nodes deterministic functions for now.

```text
START → load snapshot ─┬→ Quant ─────┐
                       └→ Catalyst ──┴→ Synthesis → Verify → END
```

Give Quant and Catalyst separate typed output fields. Make Synthesis wait for both and run exactly once. Print a short trace with node names, evidence IDs and final status. Keep the original alert independent of research. Show how the same run behaves when the news fixture is empty. A price move can be observed even when the cause remains unknown.

**Done when** a test proves that both branches finish before synthesis regardless of completion order. A second test proves that missing evidence cannot become a confirmed catalyst. Give Ian the exact command to rerun both without network calls.

**Exercise** Predict the final state with the article removed. Find the code responsible for merging both branches.

## Session 3 — Add a supervisor and a bounded follow-up

Add a conditional route when evidence is missing. Allow one follow-up search against a fake read-only source. Return to verification or finish with an unresolved cause. Track attempts in graph state. Ignore sources first available after the run's fixed cutoff. Preserve publication and first-seen times separately.

**Done when** tests cover an immediate match, a match after follow-up, an empty result and a late article. The trace must prove that no path loops forever.

**Exercise** Explain why an article published at 9:30 but first available to Signum at 9:40 cannot explain what Signum knew at 9:35.

## Session 4 — Give agents real decisions

Introduce an injectable model interface. Give the Catalyst agent a limited choice of approved read-only lookup tools. Let Synthesis propose an original hypothesis, request a specific missing fact within the existing budget, or abstain. Separate observations, inferences, counterevidence and invalidation conditions. Validate structured outputs with Zod or the repository equivalent. Require valid evidence IDs and check whether the evidence supports the claim. Keep model selection configurable. Use a mock provider by default and document an optional, budgeted smoke test with synthetic data.

**Done when** mocked tool calls, malformed output, irrelevant citations and abstention have tests. Explain which decisions the model makes and which constraints the application enforces.

## Session 5 — Connect Signum and add specialists

Connect one verified read-only source at a time. Begin with Desk Intelligence and Market Rotation. Add a Rotation specialist for sector and theme relative strength, then a Macro specialist for Market Pulse, FedWatch and Catalyst Radar where available. Give each branch only the data it needs. Label relative performance as a proxy for sector leadership. Claims about actual fund flows require flow data. Record missing or stale data explicitly. Treat news text as untrusted content.

**Done when** a sanitized snapshot runs through the graph, contains attributable evidence, and a slow or unavailable source cannot delay the existing notification path.

## Session 6 — Verify and record research

Add independent risk review and deterministic validation. Save versioned research runs, including rejected and inconclusive results, in a local test store using existing conventions. Record the cutoff, evidence IDs, model and prompt versions, horizon, benchmark, invalidation criteria, run cost and duration. Make retrying the same run safe against duplicate records. Keep later outcomes separate from the original hypothesis.

**Done when** an integration test demonstrates that re-running a saved input cannot overwrite the original thesis or leak future data. Compare the graph against a single-model baseline on the same fixtures before expanding it. Track unsupported claims, missed evidence, cost and latency.

Later work can add daily scheduling, intraday triggers, historical comparisons and forward paper tracking. Test repeatable rules separately from one-off news events.

## STATUS.md template

Keep this short and current. Replace stale details when the next session ends.

- Last completed session and current branch
- Files changed and entry point to inspect
- Decisions made and why
- Check command, actual result and any unverified behavior
- Open issue or data gap
- Next single task and its acceptance test

## When to work in parallel

Start with one editing session. After the shared types and fixtures are committed, separate worktrees can implement independent adapters. For example, one session can own Rotation and another can own Macro. Keep graph wiring, shared schemas, lockfiles and integration tests with one owner. Merge and test each adapter separately. A read-only reviewer can inspect the current diff at any time.

## References

- [Codex best practices](https://learn.chatgpt.com/guides/best-practices)
- [Codex IDE commands](https://learn.chatgpt.com/docs/developer-commands?surface=ide)
- [VS Code Agents window and worktrees](https://code.visualstudio.com/docs/agents/run/agents-window)
- [LangGraph TypeScript workflows and agents](https://docs.langchain.com/oss/javascript/langgraph/workflows-agents)

# Signum

**See the signal.**

Private market-intelligence workspace for scheduled briefings (premarket / midday / Close / Postmarket in **America/Chicago**), a market overview, research archive, shared watchlists, proposals, and Data Operations. Built with Next.js App Router, Supabase, and replaceable provider adapters.

## Local setup

```bash
npm ci
cp .env.example .env.local
npm run check:env
npm run dev
```

On PowerShell, use `Copy-Item .env.example .env.local` instead of `cp`. If the execution policy blocks the `npm.ps1` shim, use `npm.cmd` for the npm commands. Do not overwrite an existing `.env.local` that contains credentials.

The template already enables the fixture demo. Keep `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` blank; do not add placeholder credentials. Setting both the Supabase URL and anon key disables demo-cookie sign-in even when `DEMO_MODE=true`.

Open [http://localhost:3000](http://localhost:3000), then use **Enter as admin** or **Enter as member** on `/login`. No Supabase project or paid provider key is required for this local path.

### Demo mode

| Flag | Effect |
| --- | --- |
| `DEMO_MODE=true` | Cookie-based demo sessions when Supabase is not configured |
| `ALLOW_MOCK_PROVIDERS=true` | Mock market/news/macro/corporate/AI/email when live keys are missing (`NODE_ENV !== production`) |

Mocks are **forbidden in production** (`mocksAllowed` fail-closed). Fixture dashboard/archive data is served when demo auth is active.

### Local UI with hosted market data

For an existing Signum member, set `SIGNUM_LOCAL_LIVE=1`, `DEMO_MODE=false`,
`ALLOW_MOCK_PROVIDERS=false`, and `NEXT_PUBLIC_APP_URL=http://localhost:3001` in
the ignored `.env.development.local`. Add only the hosted project's public
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Do not copy
service-role or provider secrets. Start `npm run dev -- --hostname localhost --port 3001`
and sign in on [localhost](http://localhost:3001/login).

The UI and hot reload run locally. Selected market, news, scanner, position and
watchlist reads use the signed-in member's permissions on the hosted Signum API.
Manual book creation, deletion, and manual lot changes use the signed-in member's usual
permissions. Linking, disconnecting, and syncing a brokerage use the hosted
Signum API with the same user session. No SnapTrade keys are needed locally.
Admins can also run heatmap discovery and approve its suggestions.
Other workspace writes remain blocked in this mode. Dashboard round trips include the local-to-Vercel
hop; server processing measures the hosted dashboard handler. Market timestamps
still reflect the provider, not the request time. To return to the fixture setup
above, remove the live overrides and restart development.

### Heatmap company search

Only admins in a live workspace can run company and theme searches or save
their suggestions.

Set `OPENAI_HEATMAP_API_KEY` in the ignored `.env.development.local` and restart
the dev server. On Vercel, configure the same server-only variable for the
target environment. Use a separate OpenAI key for each feature to keep usage
attributable. This feature has no shared-key fallback. The optional
`OPENAI_HEATMAP_MODEL` defaults to `gpt-6-luna` for company scans.
`OPENAI_HEATMAP_THEME_MODEL` defaults to `gpt-6.3-astra` for theme research.

**Find new companies** starts a billable web search in batches of four groups.
Company searches send group names, types and tickers. **New themes** sends the existing
group names and optional topic with the research instructions and date. Review the source and
market cap for each candidate, then choose **Add selected** to append it to
shared coverage. Suggestions expire after one hour. Existing members stay in place.
Closing the discovery dialog keeps the current results and selections while
the dashboard stays open. Start another search to replace the results.

### Desk intelligence research

Set a dedicated server-only `OPENAI_DESK_INTEL_API_KEY` in
`.env.development.local` or the target Vercel environment.
`OPENAI_DESK_INTEL_MODEL` defaults to `gpt-6-luna`. Only an admin in a live
workspace can start a billable **Research moves** run. Opening or refreshing
the dashboard reads saved results.

The desk covers SPY and every distinct underlying in the open books, starting
with the largest absolute stock moves. Each batch covers four underlyings, plus
SPY in the first batch. It can make one request to review up to two public
excerpts per holding and one web request with up to eight search steps. Public
stock returns and industry context guide the search. Account details, position
sizes, option premiums and P&L stay out of model requests.

The model searches separately for issuer news and for events at peers,
suppliers, customers or competitors since the previous trading close. It
decides which links are meaningful and assigns each affected stock its own
sentiment from −10 (bearish) to +10 (bullish). The desk groups distinct
articles under each holding and ranks both holdings and articles by the
strongest visible absolute sentiment. Filters count holdings. An article
can affect several holdings differently. An opposing view
is labeled separately from the stock's actual return. Web stories require a
cited source and a publication date in the session window. A connection
suggests a possible explanation and does not establish causation.

Workspace members share article reviews by normalized URL. Repeated runs
within a market phase reuse web results, including empty checks. On an
explicit admin run after the open, noon Central or close, the desk can
refresh SPY and search for missing direct or sympathy stories. It retains
confirmed stories for the trading session.
Production uses the existing Supabase `desk_intelligence_briefs` table and
requires the service role. Filter `ai_usage_events` by `desk_article_review`
or `desk_move_search` to audit requests, tokens and search steps.
Development without service credentials uses `.next/cache/desk-research/`
and a per-workspace `usage.ndjson`. Clearing that cache also removes local
usage history and allows future admin runs to repeat work.

### Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Next.js development server |
| `npm run lint` | ESLint |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test` | Vitest unit/integration |
| `npm run test:e2e` | Playwright e2e (starts `npm run dev` with demo env) |
| `npm run page:audit -- /settings` | Read-only Cursor SDK page audit (Grok 4.6 xhigh) |
| `npm run page:improve -- /denied` | Isolated page improvement loop (never merges or pushes) |
| `npm run page:inspect -- /settings` | Demo-app Playwright baseline (no agents) |
| `npm run page:routes` | Inventory app routes and recommended risk (read-only) |
| `npm run page:models` | Discover and pin Grok 4.6 xhigh from `Cursor.models.list()` |
| `npm run page:status` | Show the latest (or named) page-harness run phase |
| `npm run build` | Production build |
| `npm run seed` | Local seed helper (checklist only; DB seed via Supabase) |
| `npm run bootstrap:admin` | Bootstrap admin profile/membership (service role) |
| `npm run check:env` | Report present/missing/invalid env (no values printed) |
| `npm run test:pdf` | Smoke-render a PDF via `@react-pdf/renderer` |
| `npm run test:market-smoke` | Opt-in live market smoke (`MARKET_DATA_SMOKE=1`) |

## Backend setup

Owner-facing stand-up (Supabase, Vercel, providers, licensing, Production gates):

| Doc | Topic |
| --- | --- |
| [docs/MANUAL_BACKEND_SETUP.md](docs/MANUAL_BACKEND_SETUP.md) | Full walkthrough (canonical) |
| [docs/BACKEND_SETUP_CHECKLIST.md](docs/BACKEND_SETUP_CHECKLIST.md) | Checkbox tracker |
| [docs/ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md) | Env inventory from `src/lib/env.ts` |
| [docs/PRODUCTION_LAUNCH_RUNBOOK.md](docs/PRODUCTION_LAUNCH_RUNBOOK.md) | Go/no-go, pause, rotation, rollback |
| [docs/owner-market-data-checklist.md](docs/owner-market-data-checklist.md) | Shared realtime licensing steps |

Production must keep `ALLOW_MOCK_PROVIDERS=false` and `DEMO_MODE=false`. Do not enable scheduled Production email until the launch runbook gates pass.

## Environment overview

See [`.env.example`](.env.example) and [docs/ENVIRONMENT_VARIABLES.md](docs/ENVIRONMENT_VARIABLES.md). Important groups:

- **App / cron:** `NEXT_PUBLIC_APP_URL`, `CRON_SECRET`
- **Flags:** `ALLOW_MOCK_PROVIDERS`, `DEMO_MODE`
- **Supabase:** URL, anon key, service role, `BOOTSTRAP_ADMIN_EMAIL`, optional `FIRM_ID`
- **Market routing:** `MARKET_DATA_*`, `ALPACA_*`, `MASSIVE_*`
- **Market / news / macro:** `FINNHUB_API_KEY`, `ALPHA_VANTAGE_API_KEY` (secondary earnings calendar), `FRED_API_KEY`, `NEWS_RSS_FEEDS` (comma-separated allowlisted URLs), optional `EDGAR_USER_AGENT`
- **AI:** Anthropic / Gemini keys + models, `AI_DEFAULT_PROVIDER`, or Vercel AI Gateway
- **Email:** `RESEND_API_KEY`, `EMAIL_FROM`
- **Storage:** `STORAGE_BUCKET` (default `reports`)
- **Brokerage (optional):** `SNAPTRADE_CLIENT_ID`, `SNAPTRADE_CONSUMER_KEY` (server-only; read-only SnapTrade linking, live holdings sync, and Import past trades)

## Documentation

| Doc | Topic |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | Boundaries, data flow, adapters |
| [docs/data-sources.md](docs/data-sources.md) | Finnhub, FRED, RSS, EDGAR, Resend |
| [docs/report-methodology.md](docs/report-methodology.md) | Coverage, movers, causality, citations |
| [docs/scheduling-and-jobs.md](docs/scheduling-and-jobs.md) | Chicago schedule, cron, stages |
| [docs/automated-briefing-setup.md](docs/automated-briefing-setup.md) | Env, migrations, cron, recipients, fixture mode |
| [docs/briefing-implementation-status.md](docs/briefing-implementation-status.md) | Three-edition briefing status |
| [docs/deployment.md](docs/deployment.md) | Short deploy pointer → MANUAL_BACKEND_SETUP |
| [docs/security.md](docs/security.md) | Threat model, RLS, SSRF, invite-only |
| [docs/operations-runbook.md](docs/operations-runbook.md) | Failures, retries, delivery |
| [docs/assumptions.md](docs/assumptions.md) | Product assumptions |
| [docs/page-improvement-harness.md](docs/page-improvement-harness.md) | Cursor SDK page audit/improve CLI |
| [docs/implementation-plan.md](docs/implementation-plan.md) | Phased plan |
| [docs/implementation-status.md](docs/implementation-status.md) | Status log |

## Stack

Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · Supabase · Zod · Vitest · Playwright · `@react-pdf/renderer`

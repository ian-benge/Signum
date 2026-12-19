# Signum Research Engine · Session 5A.3 completion report

December 18, 2026, Chicago · `feat/research-engine` · Regression reference `7c476fc`

## 1. Executive summary

**Real hosted quantitative inference succeeded.** Signum downloaded actual US equity and ETF history, calculated and checked the indicators in TypeScript, and sent selected measurements to OpenAI. GPT-6.3 Astra chose additional investigations and produced structured hypotheses for NVDA and AAPL against SPY. Each run checked 86 source bars and 21 derived measurements. All three passed numerical and citation checks. None established a catalyst or a profitable strategy.

The study ends **November 10, 2017**. It demonstrates the external workflow on a documented open dataset. Current Massive EOD and Alpaca IEX measurements passed separate live, local checks. Both account feeds stayed out of OpenAI requests. No provider subscription, account setting, credential, production spending limit or deployment changed.

The application recovered six fresh admin reviews over two batches, five eligible Desk editorial and interpretation calls, three report stages and all 31 repository-defined company groups in controlled comparisons. Live OpenAI research and controlled application tests are reported separately below. The aggregate OpenAI estimate was **$0.480882 of $5**, including one unusable evaluation response.

## 2. Why the integration failed

- The previous policy correctly recognized that evidence packs mixed private holdings, market observations, third-party text and local analysis. It checked the whole pack against a category with no eligible destination. Eligible actions lost their entire input. Some denials appeared as model failures, and the admin client could stop on the first warning.
- The discovery filter covered too little of the repository's actual taxonomy. The report pipeline lacked an accurate record of which editing stages contributed to the displayed result.
- The current market route required a documented processor grant. A working API key, data delay, successful local calculation or a synthetic model run could not supply that evidence. The current Massive integration also assumed the wrong daily timestamp and release boundary for the available data.
- The earlier `unsupported_catalyst` result had no retained, trustworthy offending passage. Its exact trigger cannot be reconstructed. This session reproduced the rejection with a controlled event assertion, isolated it from a forged-number case and added field-level diagnostics. It did not relax the rejection to obtain a passing run.

## 3. Provider selection and evidence rights

**Historical source selected.** Boris Marjanovic's [Huge Stock Market Dataset, version 3](https://www.kaggle.com/datasets/borismarjanovic/price-volume-data-for-all-us-stocks-etfs/versions/3) has [publisher metadata](https://api.kaggle.com/v1/datasets/view/borismarjanovic/price-volume-data-for-all-us-stocks-etfs) identifying the license as CC0 and describing split and dividend adjustment. Version 3 was published November 16, 2017. The [CC0 dedication](https://creativecommons.org/publicdomain/zero/1.0/) permits reuse and adaptation of the rights the publisher can grant. This is the basis for processing the selected measurements with a third party. It provides no warranty about data quality or unrelated third-party rights.

The adapter checks the entire downloaded file against a reviewed SHA-256 digest for NVDA, AAPL, JPM, XOM or SPY before admitting any bar. The last 43 dates are the full weekdays September 13 through November 10, 2017, between US market holidays. Eastern open and close times account for the daylight-saving change. Unsupported symbols, changed bytes, an unexpected redirect, malformed prices, missing sessions or ambiguous timestamps fail closed. Only the optional benchmark can drop out independently. No Kaggle key or local market credential is needed.

| Candidate | Evidence and decision |
| --- | --- |
| Massive, formerly Polygon.io | [Individual terms, section 7](https://massive.com/legal/individuals-terms-of-service) and [market-data terms, sections 1, 4, 5, 8 and 9](https://massive.com/legal/market-data-terms-of-service) contemplate processors acting on a qualifying user's behalf. Source-specific conditions take precedence. Personal nonbusiness use, processing only on the user's behalf, independent reuse or training, retention and deletion obligations all matter. The key did not establish the account classification, applicable exchange addenda or project settings. [Agent support](https://massive.com/agents) establishes technical feasibility. Current inference stays disabled. |
| Massive delivery modes | [Custom bars](https://massive.com/docs/rest/stocks/aggregates/custom-bars) support split adjustment. The Basic [daily release](https://massive.com/knowledge-base/article/on-the-free-basic-plan-when-can-i-pull-the-previous-trading-days-data) is at 20:15 ET. The research adapter requests released days only. Delayed and real-time service require their own plan and processing rights. Neither is inferred from default adapter labels or successful daily access. [Timestamp convention](https://massive.com/knowledge-base/article/what-timezone-are-massives-timestamps-in) and [volume construction](https://massive.com/knowledge-base/article/how-does-massive-create-the-open-high-low-close-volume-aggregate-bars) affect session matching and participation. |
| Alpaca | Existing credentials returned split-adjusted IEX history. The [market data agreements](https://alpaca.markets/disclosures/market-data) and [prior account analysis](DESIGN.md#personal-use-evidence-and-the-remaining-decision) leave the applicable derivative and processor rights unresolved. IEX volume measures one venue. SIP and its entitlement are separate. |
| Finnhub | The existing adapter does not establish the required split adjustment. [Published terms](https://finnhub.io/terms-of-service) also restrict sharing and derived data. It cannot supply this workflow on the available evidence. |
| Other integrations | Existing macro, filing, news and calendar sources cannot supply a matched US stock and ETF OHLCV pair. [Coin Metrics community data](https://github.com/coinmetrics/data/blob/master/README.md) addresses digital assets. The reviewed US equity archive serves the requested instruments directly. |

Selection is explicit. A current request never silently becomes a historical study. Configured current fallback remains attributable and can lose benchmark eligibility. Explicit current provider selection disables fallback. Data costs are limited to the free public files or already configured accounts. The app checks provider capacity, request deadlines, source quality, adjustment, session coverage and rights before use. See [source and time contract](DESIGN.md#source-and-time-contract).

OpenAI generation uses `store: false`. [API data controls](https://developers.openai.com/api/docs/guides/your-data/) describe potential abuse-monitoring retention. No zero-retention assumption, unverified account grant, new agreement, provider support request or subscription was used.

## 4. Architecture

The [updated flow diagram](DESIGN.md#research-data-flow) follows the read-only adapter through a frozen capture, parallel Quant and Catalyst, Supervisor, conditional technical investigations, synthesis and deterministic verification. The [permission boundary](DESIGN.md#what-can-leave-signum) separates private development, existing application AI and future production rights.

## 5. Application behavior

- **Desk and portfolio risk.** The app interprets query intent with ordered, allowlisted concepts and validates the model's response. It keeps the raw question, holdings, financial values, identifiers and source text local. Conditional commentary and research questions augment the local findings. The risk route returns the same item array as `compileBookRisk`. Unknown concepts can still fall back to the local parser.
- **News and admin.** Web queries use fixed groups of companies from Signum’s public research lists. All members of a group lead to the same public query. The provider can observe the groups and timing. Actual membership, prices, direction, submitted URLs, prior findings and private IDs stay local. A completed web search, timely publication and an exact independent HTTPS citation are required for a newly scored article. A same-day date without a usable time is insufficient. Unmatched articles stay unscored. A completed check without new evidence is labeled separately from fresh findings.
- **Batching, storage and errors.** Per-item claims preserve cached and successful work. A restriction on one topic leaves the other eligible batches available. An actual provider-wide block stops unnecessary requests. The UI distinguishes saved results, fresh evidence, checks without a verified catalyst, deterministic analysis, insufficient evidence, restrictions and provider or model failures.
- **Reports.** The three editors select a research check, draft conditional questions and re-order sections, then approve or withhold the draft. Scenarios cover neutral, growth-led and broad-led comparisons. The app selects locally using aligned QQQ and SPY marks, inserts figures and sources, and exposes the method and fallback reason in the reader and PDF. Legacy records without method metadata say so. A model never receives the mixed report.
- **Heatmap.** All seeded company categories are recognized. The app sends curated labels or an explicitly entered public research topic. It excludes private group notes, membership, official ETF-only screens and archived groups. Private classification and reviewer identity stay local.

## 6. Before and after

`HEAD` and the tracking branch both resolved to `7c476fc`. The 5A.2 work was still in the working tree. Controlled providers let the comparison exercise the same eligible workloads without disclosing a real book or spending on Desk web search. The tests used the rendered React components in jsdom and actual route handlers, with controlled storage, authentication and external responses.

| Workflow | Reference `7c476fc` | Uncommitted 5A.2 before recovery | Session 5A.3 |
| --- | --- | --- | --- |
| Admin, five companies plus SPY | 6 fresh, 2 batches, 2 requests. The synthetic move was transmitted. | 0 fresh, 1 batch, 0 requests | 6 fresh with evidence, 2 batches, 2 requests. Repeating returned 6 cached and no additional research calls. |
| Desk move, risk, digest, Ask and query interpretation | 5 calls including mixed pack or raw question | 0 eligible external calls | 5 projected calls. Cached overlay reuse and authoritative risk items verified. |
| Article scoring | Mixed article data could reach the provider | Fresh scoring blocked | A separately sourced and matching article received a fresh score. An unverified match left the score unchanged. |
| Report editorial stages applied | 3 | 0 for mixed evidence | 3 of 3. Deterministic, simulated, assisted and withheld outcomes distinguishable. |
| Company discovery from the repository migration | 31 groups | 0 groups | 31 groups in 8 bounded scan batches. Explicit public topic path passed separately. |
| Research ingestion on the available Massive account | No comparable current run | No aligned daily series under the old assumptions | 40 NVDA plus 40 SPY bars, 19 measurements, 99 checked IDs. Local only. |

The live account checks used no fallback, model requests or model spend. At 05:28:28 UTC on December 19 the Massive capture took 592 ms and the graph plus capture took 727 ms. Both relative-volume windows were withheld across the trading-hours change. At 05:28:33 UTC Alpaca IEX returned 40 plus 40 bars, 21 measurements and 101 checked IDs in 634 ms for capture and 775 ms overall. Both covered October 23 through December 18, 2026.

**Scanner and notifications.** All 14 repository modules loaded in the scanner measurement matched the reference tree. With the August 17, 2026 14:42 UTC fixture, the actual `evaluateScan` path returned 40 lists and 171 alerts for 34 synthetic symbols, identical on repetition. After 100 warm-ups, 25 batches of 100 evaluations had a median of 3.50 ms per scan and a 95th percentile of 4.06 ms across batch averages. This checks the computation path on this machine. It excludes browser, database and live-provider latency. Existing notification tests ran with controlled delivery. No live alert was sent.

## 7. Quantitative feature inventory

[market-quant.ts](../../src/lib/research-engine/market-quant.ts) reuses the repository's market-math, scanner, chart and watchlist functions. It calculates up to 21 observations. The three local-only kinds are dollar change, absolute volume and the dollar moving average. The remaining 18 are candidates for the historical context. An indicator still needs sufficient eligible inputs.

| Measurements | Minimum inputs | Calculation and units |
| --- | --- | --- |
| Return and dollar change | Previous regular close and latest eligible mark | Percentage change and dollar difference. During eligible regular trading the mark is the last completed five-minute close. |
| Open-to-mark return | Actual session open and eligible close | Percent of the open. In the archive this is an open-to-close daily measure. |
| Five- and 21-session returns | 6 or 22 consecutive completed closes | Percentage change between endpoint closes. |
| SPY return and issuer spread | Same two endpoints for both instruments | SPY percent change, then issuer minus SPY in percentage points. |
| Five- and 21-session relative returns | 6 or 22 aligned closes per instrument | Difference of cumulative simple returns, in percentage points. |
| SPY correlation and beta | 22 aligned closes per instrument | Pearson correlation on 21 daily simple returns, and covariance divided by benchmark variance. Omit undefined ratios when variance vanishes. |
| Reported daily volume | One completed day | Feed share count. No consolidated claim. Archive trading hours and volume adjustment remain unverified. |
| Relative volume and sustained participation | 21 or 25 full-length days of comparable coverage | Latest volume over the previous 20-day mean, and the latest five-day mean over the preceding, disjoint 20-day mean. Multiples require known quantities and a positive baseline. |
| SMA, distance and drawdown | 20 completed closes | Arithmetic mean in USD, percent above or below it, and percent below the highest closing price in that window. Include the latest close. |
| Directional persistence | 11 closes | Percentage of ten daily changes strictly above zero. Flat days stay in the denominator. |
| RSI | 15 closes | Wilder index on a 0–100 scale. Seed gains and losses with means of the first 14 changes in the captured series, then smooth using weight 1/14. Withhold an all-flat series. Results depend on the cited seed history. |
| Five- and 21-session realized volatility | 6 or 22 closes | Sample standard deviation of daily log returns times √252, expressed in percent to two decimals. |

The calculation retains exact local inputs, ordered bar IDs, a measurement ID, full local value, unit, method, window and limitations in memory. Public historical prices use the publisher's adjustment. Current prices are split-adjusted and exclude dividends. Calculating a change on the archive does not reconstruct an unadjusted historical tape. A comparison requires consistent adjustment across both instruments.

## 8. Technical Research Agent

Astra first sees the permitted starting view. It can assess, abstain or request another view by name with the issuer symbol. The Supervisor rejects unknown names, added arguments, repeated or empty views and budget overruns. TypeScript selects the incremental results from the frozen Quant output. No follow-up calls another market provider.

| Read | Question it can investigate |
| --- | --- |
| `analyzeVolumeBehavior` | Did participation persist over several sessions or spike on the last day? |
| `analyzeVolatilityRegime` | Did realized volatility expand or contract, and how much of the last move occurred after the open? |
| `inspectTrendStructure` | Do persistence, the closing high, RSI and distance from the moving average support the same interpretation? |
| `compareBenchmarkPerformance` | Does relative momentum survive across windows and how closely did the issuer move with SPY? |

The actual request offers only tools that can add eligible evidence. At most four reads are possible. The harness also leaves room for two final turns when the caller sets tighter model or iteration limits. A technical assessment includes competing readings and missing information. Synthesis receives the checked assessment as tentative, can disagree and can still abstain.

## 9. Live model execution traces

All three runs executed the real Responses API with `gpt-6.3-astra` at low reasoning effort for both model roles. The first two ran on the same pinned NVDA and SPY observations with different starting views. The third verified the centralized grant with a different issuer and a lower tool limit. Each capture included two 43-day series and produced 21 measurements. Each generation had a separate input-token request.

| Capture cutoff, December 19 UTC | Initial → final facts | Reads chosen in order | Final model path |
| --- | --- | --- | --- |
| NVDA light, 05:15:02.430 | 4 → 18 | `analyzeVolumeBehavior` → `analyzeVolatilityRegime` → `inspectTrendStructure` → `compareBenchmarkPerformance` | Technical assessment → hypothesis → review required |
| NVDA rich, 05:16:18.923 | 8 → 18 | `analyzeVolumeBehavior` → `analyzeVolatilityRegime` → `inspectTrendStructure` → `compareBenchmarkPerformance` | Technical assessment → hypothesis → review required |
| AAPL rich, 05:28:52.394 | 8 → 11 | `analyzeVolumeBehavior` → `analyzeVolatilityRegime` | Technical assessment → hypothesis → review required |

For example, the last run started with the rich view. The first read supplied the ratio of five-day to prior 20-day volume. The second added the intraday return and short volatility. The two-read limit left no additional calls available. The model identified missing information about the distribution of volume and the path of daily returns. No model was given an invented path or a news event.

## 10. Authorized quantitative contexts

The light view starts with issuer return, five-session return, the current SPY spread and relative volume. Rich adds the 21-session return, distance from SMA, 21-session volatility and five-session SPY spread. For each observed tuple, the request also contains the method, window, unit and a timeline keyed by its ID. Availability is the latest receipt of its dependencies. These are examples from the live NVDA runs.

| Kind | Model value | Unit | Evidence ID |
| --- | ---: | --- | --- |
| `return_pct` | 5.269823 | percent | `quant-45a378028a6939e1` |
| `return_5_session_pct` | 3.569888 | percent | `quant-6334aaebb081317c` |
| `relative_to_spy_pp` | 5.300810 | percentage points | `quant-8afc7dc1d988be79` |
| `relative_volume_20_session` | 2.452560 | multiple | `quant-59f0fd9d5d9272d5` |
| `close_vs_sma_20_session_pct` | 6.493890 | percent | `quant-c3371cc488f6e3bf` |
| `relative_to_spy_21_session_pp` | 11.789678 | percentage points | `quant-4026baad0532603e` |
| `intraday_return_pct` | 1.436080 | percent | `quant-282f2b8895c25394` |
| `realized_volatility_5_session_pct` | 43.93 | annualized percent | `quant-9794d263b3bdcc61` |
| `drawdown_20_session_pct` | 0 | percent | `quant-1accf571ced64537` |

The observed sample ended at 21:00 UTC on November 10, 2017. The data arrived in December 2026. Source reference `kaggle:borismarjanovic:v3:cc0`, daily interval, split and dividend adjustment, unknown publication time, unknown volume coverage and the retrospective restriction accompanied the observations. No raw bar array was sent.

## 11. Actual model-generated hypotheses

Each prediction is for **five trading sessions** after the November 10, 2017 sample end. The titles and predictions are quoted. The supporting reasoning is summarized from the original CLI output, which clipped long fields and retained the first counterargument, risk and falsifier. All three outputs had empty factual-claim arrays.

### NVDA closing strength may persist despite elevated volatility

- **Prediction.** “NVDA closes above its sample end close and outperforms SPY over the forecast horizon”.
- **Observations.** The final return was +5.269823% (`quant-45a378028a6939e1`), the 21-session SPY spread was +11.789678 percentage points (`quant-4026baad0532603e`), relative volume was 2.452560× (`quant-59f0fd9d5d9272d5`), drawdown from the 20-session closing high was 0% (`quant-1accf571ced64537`), and annualized five-session volatility was 43.93% (`quant-9794d263b3bdcc61`).
- **Mechanism and alternative.** A closing high with heavy participation could reinforce established relative strength. A large advance with heavy volume could also mark temporary exhaustion.
- **Risk and falsifier.** Elevated realized volatility leaves room for a sharp reversal. The declared falsifier was a terminal close at or below the sample-end price. Relative underperformance would independently disconfirm the SPY leg of the prediction.
- **Missing evidence.** Historical persistence of similar heavy-volume moves at closing highs, plus verified feed volume coverage and adjustment conventions.

### NVDA closing strength may give way to partial retracement

- **Prediction.** “NVDA closes below its sample-end close while remaining above the close preceding the final advance.”
- **Observations.** Final return was +5.269823% (`quant-45a378028a6939e1`), open-to-close return was +1.436080% (`quant-282f2b8895c25394`), relative volume was 2.452560× (`quant-59f0fd9d5d9272d5`), the close was 6.493890% above the 20-session SMA (`quant-c3371cc488f6e3bf`), and annualized five-session volatility was 43.93% (`quant-9794d263b3bdcc61`).
- **Mechanism and alternative.** Much of the gain was already present at the open. The smaller regular-session rise gives weaker support for continuation after a price extension. The positive open-to-close return and heavy volume could still indicate durable momentum.
- **Risk and falsifier.** Volatility could push the terminal close outside the predicted range. The declared falsifier was a terminal close at or above the sample-end close. A terminal close at or below the preceding close would also miss the predicted range.
- **Missing evidence.** The intraday price path and volume distribution, the history of retracements after comparable opening gains, and verified volume coverage and adjustment conventions.

### AAPL volatility compression may precede a partial reversal of the broader advance

- **Prediction.** “AAPL closes below its sample-end close, with a narrower premium to its moving average.”
- **Observations.** Final return was −0.330956% (`quant-7d30b3be3a04b7b2`), 21-session return was +12.371333% (`quant-0f6565687c9fc7da`), the close was 6.169463% above the 20-session SMA (`quant-42b4de2051f496e2`), and annualized volatility was 9.49% over five sessions (`quant-c7904866d7349c30`) and 20.79% over 21 (`quant-531d803ae454a43a`).
- **Mechanism and alternative.** Momentum could be weakening after a strong advance, with compressed realized volatility and a modest final decline. The alternative is orderly consolidation within a persistent uptrend.
- **Risk and falsifier.** The shorter volatility estimate may be unstable. The declared price falsifier was a terminal close at or above the sample-end close. An unchanged or wider premium would miss the moving-average leg.
- **Missing evidence.** Reversal frequency after comparable trend extensions and volatility contraction, the daily-return sequence behind the compression, and the distribution of volume across rising and falling sessions.

**Interpretation.** Both NVDA runs reached the same 18 measurements and used the same four tools. They made opposing forecasts. One pair cannot separate the effect of the starting context from model variability. Grounded measurements support more than one interpretation. No claim of forecasting quality follows.

## 12. Independent verification and evaluation

Each live verdict was `verified_market_observations` with 107 checked IDs, an unresolved cause, `review_required` and `observations_matched`. The verifier reconstructs selected facts from frozen inputs and checks exact six-decimal model copies, evidence IDs, uniqueness, issuer return, securities and the union of inference citations. It reuses the feature implementation. Independent numerical examples and threshold tests in [market-quant.test.ts](../../src/lib/research-engine/market-quant.test.ts) test that shared arithmetic. It cannot validate the economics of an explanation or prove a forecast.

A separate **fictional** [calibration suite](../../src/lib/research-engine/calibration.ts) used GPT-6 Luna in one structured batch. It scored **10/10** on label, correct abstention choice, required citation keys and exact numeric evidence. Five cases required abstention. This is a small closed rubric, independent of the open-ended production of hypotheses.

| Probe | Expected and observed |
| --- | --- |
| Breakout, +4% issuer, +0.2% benchmark, volume 2.4× | Strong participation |
| Only change the preceding volume multiple to 0.45× | Weak participation |
| +3% issuer and +2.95% benchmark | Benchmark-like behavior |
| 9% short and 31% longer volatility | Compression |
| −4% week and +14% month | Conflicting horizons |
| Price move alone, three sessions stale, or seven of 22 closes available | Abstain on each of three distinct gaps |
| Alleged earnings explanation with zero event sources | Abstain on unsupported cause |
| Same-window readings of +4% and −4% | Abstain on contradiction |

The first calibration request returned an envelope named `results` incompatible with the transport's strict `result` field. It was counted and left unscored. Correcting the evaluation schema produced the scored run. The market verifier was unchanged by that repair. The diagnostic for a controlled earnings assertion identified `technical / interpretation / unsupported_catalyst`. A separately altered number failed as `unsupported_observation`. Neither reached synthesis. Development diagnostics report only stage, field, rule, reason or HTTP status.

## 13. Cost and latency

Each step below shows input tokens / output tokens followed by elapsed milliseconds, including token counting. The first four possible steps are reads. Capture time precedes the graph. End-to-end times include local work and can differ from the sum of rounded steps.

| Step | NVDA light | NVDA rich | AAPL rich |
| --- | ---: | ---: | ---: |
| Capture | 1,204 ms | 849 ms | 781 ms |
| Volume | 1,670 / 21 · 2,897 | 2,296 / 21 · 2,178 | 2,312 / 21 · 2,335 |
| Volatility | 1,810 / 23 · 2,112 | 2,436 / 23 · 1,827 | 2,452 / 23 · 2,112 |
| Trend | 2,246 / 20 · 1,865 | 2,711 / 20 · 1,405 | — |
| Benchmark | 2,997 / 20 · 1,921 | 3,151 / 20 · 2,132 | — |
| Assessment | 3,643 / 341 · 6,826 | 3,643 / 328 · 6,796 | 2,542 / 390 · 8,135 |
| Synthesis | 4,108 / 541 · 10,160 | 4,095 / 553 · 11,296 | 3,054 / 602 · 11,238 |
| Total | 16,474 / 966 · 27,679 | 18,332 / 965 · 26,880 | 10,360 / 1,036 · 24,931 |

| Launch | Count / generation requests | Input / output tokens | Estimated USD | Conservative accounted USD |
| --- | ---: | ---: | ---: | ---: |
| NVDA light | 6 / 6 | 16,474 / 966 | 0.170432 | 0.404932 |
| NVDA rich | 6 / 6 | 18,332 / 965 | 0.185256 | 0.445764 |
| Luna unscored, 3,776 ms | 1 / 1 | 510 / 774 | 0.000438 | 0.0005787 |
| Luna scored, 5,072 ms | 1 / 1 | 510 / 770 | 0.000436 | 0.0005765 |
| AAPL rich | 4 / 4 | 10,360 / 1,036 | 0.124320 | 0.273504 |
| **Session 5A.3** | **18 / 18** | **46,186 / 4,511** | **0.480882** | **1.1253552** |

The estimate uses reported generation usage and the configured standard short-context rates per million text tokens for [Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) ($8 input and $40 output) and [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) ($0.10 and $0.50). Conservative accounting uses higher reservation rates. It is separate from the estimated expense. Actual invoiced charges can differ. The session ledger covers all paid launches here, including the failed evaluation, and excludes the earlier 5A.2 session. CLI ceilings apply per invocation. There is no persistent cross-process billing lock.

## 14. Remaining limits

- These observations predate current trading by years. They are unsuitable for current decisions, point-in-time replay or a profitability study. Hindsight, provider adjustments, selection bias and memorized historical information remain possible. The model saw no future bars.
- Only the five reviewed file versions are enabled. Any other symbol or file revision needs its own validation and digest. Daily volume coverage is uncertain. The research graph has no real event evidence. Raw intraday paths, longer trajectories, sector controls and prevalence of analogous patterns remain open research questions.
- The rights to send present-day account data to OpenAI remain unconfirmed. The authenticated **application** comparisons used controlled responses. They establish routing, rendering, storage behavior and payload selection. They cannot predict the relevance of live web results or the frequency with which an external editor will meet the schema. The Desk web key and research key are separate. The inspected local configuration lacked a Gateway, Anthropic or Gemini editorial credential. No credentials were repurposed.
- The model may infer topics from public company groups and allowed concepts. The app keeps membership matching and raw text local. Public-web attribution depends on exact source matches and publication evidence. Some legitimate items will remain unscored. The conditional report editor has less information than an editor allowed to read the entire report.
- This session left persistence, new distribution rights, deployment, forecasting, trade execution and Session 5B untouched.

## 15. Independent review and final checks

Five specialized Astra investigations started read-only and covered application behavior, providers, external contexts, quant and independent review. The reviewer separately ran 108 controlled tests in eight files and re-inspected the fixes. No outstanding material issue was reported in the final focused review.

| Review finding | Resolution and regression protection |
| --- | --- |
| A completed response could contain a failed web step or omit the search status. | Require an explicitly completed search. Only count sources attached to completed calls. Test both failed and absent status. |
| A retained cached story could look freshly discovered. | Classify a check that retained only previous evidence separately from newly verified findings. |
| A custom ceiling could offer a read with too few turns left to finish. | Clamp reads by the tool ceiling and both turn ceilings minus two. Tests cover zero, one and two available reads under tighter limits. |
| A changed number test also asserted an event, so the wrong rejection could satisfy it. | Isolate the event and number failures and assert each reason. Verify a missing return anchor separately. |
| Verification shares arithmetic with Quant. | Retain hand-checked calculations, threshold cases, tamper tests and paired-window checks alongside graph recomputation. |

The full Vitest run passed **1,530 tests in 269 files** in 196.29 seconds. TypeScript and repository ESLint passed. Prettier checked 29 research files at width 100 and 51 application files at the existing default. Git whitespace and untracked-file checks passed. The separate `test:desk-intel` scenario passed all 12 checks, including unsupported claims and prompt injection.

The exported demo covers were rendered and inspected for premarket, midday and postmarket. A long generation label wrapped awkwardly, so the final layout puts the generation method on a dedicated line. All three covers were rendered again and verified for assisted, restricted and legacy reports. After that layout adjustment, 87 report tests across 16 files, type checking, focused lint and formatting passed again.

Before publication, the full suite again passed all 1,530 tests and the production build passed with live verification disabled. The publishable diff was checked for local credentials, environment files, raw datasets, logs and files outside the session scope. The tracked environment template contains a blank research-key field. Application recovery was evaluated with controlled providers, and the publication review used no paid model calls.

## 16. Working tree inventory

This is the cumulative feature diff relative to `7c476fc`, including the 5A.2 work. It modifies 69 existing paths and adds 15. Entries in each row are relative to its directory.

| Directory | Files |
| --- | --- |
| Root and `docs/research` | `.env.example`, `DESIGN.md`, `STATUS.md`, `SESSION_5A_3.md` |
| `scripts` | `research-demo.ts`, `research-env.ts`, `research-market.ts`, `research-market.test.ts`, `research-validation.ts` |
| `src/app/api` | `dashboard/sectors/discover/route.test.ts`, `intel/editorial-workflow.test.ts`, `intel/research/route.ts`, `intel/research/workflow.test.tsx`, `news/route.ts` |
| `src/components` | `dashboard/SectorDiscovery.tsx`, `intel/BookRiskPanel.tsx`, `intel/DeskResearch.tsx`, `intel/GenerationMeta.tsx`, `intel/SessionIntelligence.tsx`, `intel/SessionIntelligence.test.tsx`, `reports/ReportReader.tsx`, `reports/ReportReader.test.tsx` |
| `src/lib/ai` | `anthropic-adapter.ts`, `gateway-adapter.ts`, `gemini-adapter.ts`, `evidence-policy.ts`, `evidence-policy.test.ts`, `reviewed-grants.ts`, `json-parse.ts`, `orchestration.ts`, `orchestration.test.ts`, `prompt-versions.ts` |
| `src/lib` | `dashboard/sector-discovery.ts`, `dashboard/sector-discovery.test.ts`, `market-data/licensing.ts`, `market-data/schemas.ts`, `providers/types.ts` |
| `src/lib/desk-intel` | `brief-cache.ts`, `brief-cache.test.ts`, `compile.ts`, `editorial.ts`, `generate.ts`, `generate.test.ts`, `prompts.ts`, `public-research.ts`, `query-interpret.ts`, `research-provider.ts`, `research-service.ts`, `research.ts`, `research.test.ts`, `schemas.ts`, `service.ts`, `types.ts` |
| `src/lib/reports` | `content-builder.ts`, `editorial.ts`, `generation.ts`, `pdf/ReportDocument.tsx`, `pipeline.ts`, `pipeline.test.ts`, `run-on-demand.ts` |
| `src/lib/research-engine` · evidence and quant | `equity-archive.ts`, `execution.ts`, `fixture.ts`, `market-policy.ts`, `market-quant.ts`, `market-quant.test.ts`, `market-source.ts`, `market-source.test.ts`, `market.ts`, `market.test.ts` |
| `src/lib/research-engine` · graph and inference | `budget.ts`, `budget.test.ts`, `calibration.ts`, `claims.ts`, `graph.ts`, `harness.ts`, `model.ts`, `openai.ts`, `openai.test.ts`, `state.ts`, `technical.ts`, `technical.test.ts`, `tools.ts`, `trace.ts` |

## 17. Recommended reading order

1. Start with [the CLI](../../scripts/research-market.ts). Follow how a provider is pinned and how billing is enabled independently of data retrieval.
2. Compare [versioned files](../../src/lib/research-engine/equity-archive.ts) with [the account adapter](../../src/lib/research-engine/market-source.ts). Both lead to [a frozen capture](../../src/lib/research-engine/market.ts).
3. Trace `relative_to_spy_21_session_pp` through [Quant](../../src/lib/research-engine/market-quant.ts), [the projections](../../src/lib/research-engine/market-policy.ts) and [the policy](../../src/lib/ai/evidence-policy.ts). The calculation cites 44 inputs. The model cites one compact measurement ID.
4. Read [the graph](../../src/lib/research-engine/graph.ts), [technical views](../../src/lib/research-engine/technical.ts), [the harness](../../src/lib/research-engine/harness.ts) and [the transport](../../src/lib/research-engine/openai.ts) in that order.
5. Compare [baseline verification](../../src/lib/research-engine/market-verification.ts) with [model review](../../src/lib/research-engine/claims.ts). Then examine [the rendered admin workflow](../../src/app/api/intel/research/workflow.test.tsx) and [the report editor](../../src/lib/reports/editorial.ts) for two different ways of keeping sensitive inputs local.

**Exercise.** In [technical.test.ts](../../src/lib/research-engine/technical.test.ts), follow the unavailable-SPY case. Predict the missing starting measurements and tool, then run the focused test below. Explain why the issuer can still be analyzed while an altered issuer return ends the model path.

## 18. PowerShell demonstrations

Run from the repository root with the existing dependencies. The first command retrieves the public archive without an API key or model charge. The next two require the existing market credentials and show metadata and measurement names only.

```powershell
npm.cmd run research:demo -- --market --symbol NVDA --provider kaggle --observations
npm.cmd run research:demo -- --market --symbol NVDA --provider massive --summary
npm.cmd run research:demo -- --market --symbol NVDA --provider alpaca --summary
```

For hosted runs, use a dedicated `OPENAI_RESEARCH_API_KEY` in the local development file or environment. The CLI rejects a key shared with Desk or heatmap. Optional overrides are `OPENAI_RESEARCH_TECHNICAL_MODEL`, `OPENAI_RESEARCH_SYNTHESIS_MODEL` and `OPENAI_RESEARCH_CATALYST_MODEL`. The last applies to the separate Catalyst path. The calibration uses Luna. Keep tracing disabled. The following commands incur API usage. Run only the desired lines in a fresh development shell. The opt-in is a shell variable and the final block removes it.

```powershell
$env:NODE_ENV = 'development'
npm.cmd run research:demo -- --check-env
$env:SIGNUM_RESEARCH_LIVE = '1'
try {
  npm.cmd run research:demo -- --market --symbol NVDA --provider kaggle --live --explain
  npm.cmd run research:demo -- --market --symbol NVDA --provider kaggle --context rich --live --explain
  npm.cmd run research:demo -- --market --symbol AAPL --provider kaggle --context rich --reads 2 --live --explain
  npm.cmd run research:demo -- --evaluate --live
} finally {
  Remove-Item -LiteralPath Env:SIGNUM_RESEARCH_LIVE -ErrorAction SilentlyContinue
}
```

For a smaller run, `--reads 0` allows the assessment and synthesis without deeper reads. The default is four. Use `--summary` instead of `--explain` for counts and verdicts without evidence values or model text. Keep output private. Network access and model availability can change, and model wording or tool choices can vary. The archive and numeric checks are deterministic for the pinned inputs.

```powershell
npm.cmd test -- src/lib/research-engine/technical.test.ts -t "SPY is unavailable"
npm.cmd test -- src/app/api/intel/research/workflow.test.tsx src/app/api/intel/editorial-workflow.test.ts src/lib/reports/pipeline.test.ts src/app/api/dashboard/sectors/discover/route.test.ts --maxWorkers=2
npm.cmd test -- --maxWorkers=4 --reporter=dot
npm.cmd run test:desk-intel
npm.cmd run typecheck
npm.cmd run lint
$changed = @(git ls-files -m -o --exclude-standard) | Where-Object { $_ -match '\.tsx?$' }
$engine = $changed | Where-Object { $_ -match '^(scripts/research-|src/lib/research-engine/)' }
$app = $changed | Where-Object { $_ -notin $engine }
node_modules/.bin/prettier.cmd --check --print-width 100 $engine
node_modules/.bin/prettier.cmd --check $app
git diff --check
```

## 19. What remains

**No credential or permission is missing for the demonstrated historical workflow.** No external account-data grant should be added on the basis of this result.

### Massive EOD personal inference

The local profile defaults to Alpaca with fallback disabled. An explicit `--provider massive` selects Massive only. The existing keys are configured and `MARKET_DATA_LICENSE_ACKNOWLEDGED` is off. The actual subscription tier remains unverified. The adapter uses a Stocks Basic–compatible request profile against `https://api.massive.com`. It requests released, split-adjusted US daily aggregates, applies the 20:15 ET release cutoff and a five-request-per-minute local ceiling, and keeps up to 40 sessions. It labels the result `eod`. Delayed and real-time coverage and volume entitlements remain unverified.

1. Establish approval for the actual Massive account, upstream conditions, personal processing purpose and combined issuer and benchmark projection. Confirm that the actual OpenAI project is eligible for both token counting and generation with the required retention and reuse settings. The current request uses `store: false` on generation, default monitoring and private output. A narrower approval requires a narrower projection that matches it.
2. In [reviewed-grants.ts](../../src/lib/ai/reviewed-grants.ts), record separate active grants for `openai_count` and `openai`. Use `provider: "massive"`, `feed: "eod"`, `latency: "eod"`, `interval: "1d"`, `licenseScopeId: "massive:single_user_development"`, `application: "research_cli"`, `use: "personal_inference"`, `projection: "research-market-synthesis@v3"` and `retention: "store_false_default_monitoring_private_output"` if those match the documented approval. Each entry also needs a review reference, validity window, `revoked: false`, the account and dedicated research key fingerprints, and the approved symbols. Grant both NVDA and SPY on both destinations to include benchmark facts. The policy can omit an unapproved SPY dependency.
3. Keep `MASSIVE_API_KEY` and `OPENAI_RESEARCH_API_KEY` in local configuration or the shell. Once the rights and grants are in place, set `MARKET_DATA_LICENSE_SCOPE=single_user_development`, `MARKET_DATA_LICENSE_ACKNOWLEDGED=true` and `DEMO_MODE=false` locally. Use a local development shell with paid execution explicitly enabled. The CLI disables hosted tracing and selects the one-call current market synthesis path capped at $0.50.

```powershell
$env:NODE_ENV = 'development'
$env:SIGNUM_RESEARCH_LIVE = '1'
npm.cmd run research:demo -- --market --symbol NVDA --provider massive --live --summary
```

The command selects the latest released trading session. To test the current trading day's bar, run after the 20:15 ET release. Check `providerAuthorization: "matched"`, `verification: "verified_market_observations"` and `modelCalls: 1`, followed by `review_required` or `abstained`. The existing account-data grant registry is empty.

For live application editorial validation, an already authorized server-side `AI_GATEWAY_API_KEY`, `ANTHROPIC_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY` is needed for the configured model route. The web routes have separate `OPENAI_DESK_INTEL_API_KEY` and `OPENAI_HEATMAP_API_KEY` settings. Use only the dedicated credentials and the appropriate application budget. No change is needed to run the controlled regression suite. Keep Session 5B on hold.

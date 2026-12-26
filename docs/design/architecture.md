# `llm-eval-hub` Architecture Design

> Status: Approved · Branch: `dev` · Single Source of Truth for v1

## 1. Mission & Positioning

`llm-eval-hub` is an open-source, self-hosted evaluation hub and cross-project CLI/Skill for accumulating **real-world, comparative benchmark data** across:

- **Models** (canonicalized across providers and harnesses)
- **Thinking effort levels** (`none`, `low`, `medium`, `high`, `max`, `custom`)
- **AI Agent / Harness stacks** (`pi`, `omp`, `codex`, `claude-code`, `opencode`, `antigravity`, `deepseek-harness`, `zcode`, `kimi-code`, `cursor`, `minimax-code`, `generic`)

Unlike public one-shot leaderboards, `llm-eval-hub` helps individuals and teams answer practical selection questions on their own real tasks: *"For this kind of task in our stack, which model + thinking level + agent harness gives the best quality, floor reliability, speed, and cost?"*

## 2. System Architecture

```mermaid
flowchart LR
  subgraph Ext["Distributed Business Projects"]
    Skill["skills/eval-benchmark<br/>Protocol / Isolation Checklist / Rubrics<br/>(Orca recommended, not locked-in)"]
    Runners["Comparative Runs (>= 2)<br/>PI / OMP / Codex / Claude / OpenCode / Others"]
    CLI["packages/cli (eval-hub)<br/>1. L1/L2/L3 Trace Adapters<br/>2. Blind Anonymize / Unblind<br/>3. Legacy HTML Importer<br/>4. Privacy-Filtered Push"]
    Skill --> Runners --> CLI
  end

  subgraph Hub["llm-eval-hub (Local or Single-Container LAN)"]
    API["apps/server<br/>Node 24 + Hono API"]
    DB[("Sanitized Metrics Layer<br/>/data/hub.db (SQLite WAL)")]
    Blobs[("Sensitive Artifacts Layer<br/>/data/artifacts/*.gz")]
    Schema["packages/schema<br/>Zod v1 + Stats Engine + HTML Export"]
    Web["apps/web<br/>React 19 + Vite + ECharts + i18n"]

    CLI -- "EvalBundle v1<br/>(--metrics-only supported)" --> API
    API <--> Schema
    API <--> DB
    API <--> Blobs
    Web <--> API
  end
```

## 3. Core Decisions

### 3.1 Full-Stack TypeScript Monorepo (`pnpm` workspaces)
- Unifies protocol definitions, validation, statistical engine, CLI, server, and web UI in one language (`TypeScript`, `strict: true`, zero `any`).
- Eliminates dual-schema drift between backend and CLI while keeping REST/JSONL exports open for external Python analysis if ever needed.
- Uses Node 24 built-in `node:sqlite` (`DatabaseSync`, WAL mode) — zero native C++ compilation (`node-gyp`) across Windows, macOS, and Linux Docker.

### 3.2 Physical Dual-Layer Privacy Separation
- **Sanitized Metrics Layer (`/data/hub.db`)**:
  - `experiments` (includes `namespace` defaulting to `'default'` for future department RBAC)
  - `runs` (telemetry, hard checks, effort tier, canonical model, purity, billing mode, artifact flags)
  - `evaluations` (decoupled from runs; stores judge metadata, `isPrimary`, `kind`, `parentEvaluationId`, decision matrix, topic heatmap)
  - `run_scores` (dimension scores, total score, grade, rank, subtitle, pros, cons, calibration note)
  - `domains`, `domain_proposals`, `model_aliases`, `model_pricing`, `hub_settings`, `schema_migrations`
- **Sensitive Artifacts Layer (`/data/artifacts/<experimentId>/`)**:
  - `prompt.txt.gz`
  - `runs/<runKey>/thinking.json.gz`
  - `runs/<runKey>/diff-summary.json.gz`
  - `runs/<runKey>/diff.patch.gz` (**default OFF**, only written when explicitly enabled)
  - `runs/<runKey>/attachments.json.gz` (lightweight screenshots/text summaries; video stores metadata + keyframes/external URL only)
- Artifacts can be omitted at upload (`--metrics-only`) or purged later (`DELETE /api/experiments/:id/artifacts`) without losing any aggregated metrics or leaderboard history.

### 3.3 Configurable Artifact Policy
| Artifact | Default | Override | Rationale |
| --- | --- | --- | --- |
| `diffSummary` | ON | `--metrics-only` | Tiny (< 2 KB), shows code restraint |
| `diffPatch` | **OFF** | `--include-diff` | Raw diffs lack full repo context and inflate storage/leak risk |
| `thinkingTrace` | ON (gzip) | `--no-thinking` / `--metrics-only` | Core asset for analyzing reasoning style and effort scaling (~180 KB gzipped per 1 MB text) |
| `attachments` | Opt-in | Explicit attach | Keeps disk bounded; videos stay metadata/external links |

### 3.4 Comparative Invariant & Default Blind Judging
- Every experiment MUST contain `runs.length >= 2` (at least two models, or one model across two effort levels).
- `eval-hub prepare-judge` defaults to **blind anonymization** (`Candidate-A`, `Candidate-B`, ... stripping model/effort/worktree identifiers). `eval-hub unblind` restores true identities after scoring. `--open` opts out and records `judgingMode: 'open'`.

### 3.5 Canonical Domains, Rubrics & 3-Mode Governance
10 built-in domains with versioned 100-point Rubric templates:
1. `backend` (`backend-v1` — requirements 25 / architecture 20 / performance 15 / testing 15 / standards 15 / efficiency 10)
2. `frontend` (`frontend-v1`)
3. `fullstack` (`fullstack-v1`)
4. `code-review` (`code-review-v1`)
5. `debugging` (`debugging-v1`)
6. `architecture` (`architecture-v1`)
7. `testing` (`testing-v1`)
8. `devops` (`devops-v1`)
9. `media-creative` (`media-creative-v1`)
10. `research-docs` (`research-docs-v1`)

Orchestrators MUST select the closest canonical `domain` and MAY attach `proposedDomain` + `proposedDomainReason`. Server governance mode (`domainGovernanceMode`):
- `strict`: Always keep canonical `domain`; store `proposedDomain` for audit only.
- `review` (**default**): Always succeed under canonical `domain`; queue novel `proposedDomain` in `domain_proposals` for admin approval (promote & reclassify / merge alias / demote to tag / reject).
- `auto`: Auto-register novel `proposedDomain` inheriting the fallback domain's rubric and route the experiment there.

### 3.6 Decoupled Evaluations & Orchestrator/Judge Filtering
- `orchestrator` and `judge` (agent, model, effort) are first-class fields.
- An experiment supports multiple evaluations (`llm-judge`, `human-calibrated`, `human-only`). Human calibration creates a new evaluation linked via `parentEvaluationId` without mutating the original judge record.
- Dashboards filter by judge model, `judgingMode`, and `purity` (`clean`, `partial-leak`, `tainted`), warning prominently when judges are mixed or tainted runs are included.

### 3.7 Dual-Track Statistical Aggregation Engine
1. **Relative Strength Track (Bradley-Terry MLE → Elo)**:
   - Decomposes each experiment into all $\binom{k}{2}$ within-experiment pairs (tie tolerance default `1.0`).
   - Solves Bayesian-regularized MM equations (weak anchor opponent prior `0.5`) so undefeated/winless entities remain finite and linked sparse matrices calibrate across task difficulty.
   - Maps to Elo centered at `1500` (`1500 + 400 * log10(p_i / geometricMean(p))`).
   - Deterministic 200-sample experiment-level Bootstrap (Mulberry32 seed `42`) yields `[eloLow, eloHigh]` 95% CI and confidence badge (`low: n<3`, `medium: 3<=n<=7`, `high: n>=8`).
2. **Absolute & Reliability Track**:
   - Mean, median, floor (`min` / `P10`), fail rate (`score < 75 || status !== 'completed'`), relative margin vs experiment mean, hard-check pass rate, rubric dimension averages.
3. **Paired Effort Scaling**:
   - Strictly pairs runs sharing `(experimentId, canonicalModelId, provider, harness)` across distinct `effortTier` values (`none < minimal < low < medium < high < xhigh < max`).
   - Reports `ΔScore`, `ΔModelDurationSec`, `ΔReasoningTokens`, `ΔCostUsd`, `scorePer10kReasoningTokens`, and flags **overthinking regressions** (higher thinking tokens with lower score).
4. **Pareto Frontier**:
   - Non-dominated points maximizing score/Elo while minimizing latency, cost, or reasoning tokens.
5. **Four Slice Modes & Default Provider Separation**:
   - Leaderboards, recommendations, and profiles separate `(canonicalModelId, provider)` by default (`mergeProviders: false`) so provider-level degradation/quantization differences remain visible. Opt-in `mergeProviders: true` aggregates across providers for a macro model view with merged-provider count badges.
   - `same-agent`: Lock one harness, compare `(model, effort, provider)` cleanly (or `(model, effort)` when `mergeProviders: true`).
   - `compare-harness`: Lock one model, compare `(harness, effort)` impact.
   - `compare-provider`: Lock one canonical model, compare `(provider, effort)` to detect degraded relays or endpoints.
   - `combined`: Rank full `(model, effort, provider, harness)` combinations for real-world selection.

### 3.8 Anti-Pitfall Foundations
- **Harness Capability Matrix**: Transparently documents L1/L2/L3 telemetry support per AI Agent so testers know when deep thinking logs are available.
- **Model Alias Registry**: Normalizes provider-prefixed IDs (e.g., `zai-coding-cn/glm-5.4` → `glm-5.4`) across harnesses while keeping `provider` orthogonal and separated by default, with one-click historical recomputation.
- **Reference Pricing Table**: Computes `estimatedCostUsd` when subscription-plan runs omit `reportedCostUsd`, tagging `billingMode: 'api' | 'subscription' | 'unknown'`.

## 4. Web Views (Bilingual `zh-CN` / `en`)

1. **Overview Recommender (`/`)**: Domain-isolated leaderboards, `provider` filter, opt-in `mergeProviders` toggle (default OFF), `compare-provider` slice mode, 4 spotlight cards (Ceiling / Most Reliable / Fastest / Best Value), Elo + floor + hard-check table, Pareto scatter, offline summary HTML export.
2. **Effort Scaling Lab (`/effort-scaling`)**: Strictly provider-paired `none→minimal→low→medium→high→xhigh→max` curves, `provider` filter & opt-in `mergeProviders` toggle, marginal ROI table, overthinking regression warnings.
3. **Model & Harness Profiles (`/profiles`, `/profiles/:type/:id`)**: Provider-separated directory by default (opt-in merge toggle), cross-domain bar chart, domain rubric radar, thinking persona stats, cross-provider verification table, cross-harness table.
4. **Experiment Detail (`/experiments/:id`)**: Purity audit banner, evaluation switcher & human calibration drawer, sortable scoreboard, dual charts, thinking topic heatmap, technical decision matrix, per-run cards (optional diff accordion only when uploaded), side-by-side Thinking Explorer with keyword search, sanitized preview & offline HTML export, artifact purge.
5. **Admin & Governance (`/admin`)**: Bundle & legacy HTML upload, `domain_proposals` inbox & governance mode toggle, model alias registry, reference pricing editor, storage policy toggles, Harness Capability Matrix.

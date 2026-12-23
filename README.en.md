# LLM Eval Hub

**An open-source, self-hosted evaluation hub and cross-project CLI/Skill for benchmarking LLMs × thinking effort levels × AI Agent harnesses on real-world tasks.**

[中文 README](README.md) · [Architecture Design](docs/design/architecture.md) · [Standard Benchmark Skill](skills/eval-benchmark/SKILL.md)

---

## Why `llm-eval-hub`?

Generic public leaderboards rarely answer real-world selection questions for an individual or team:

- A single benchmark task is too noisy to judge a model or reasoning level;
- Different capability domains (backend refactoring, frontend UI, code review, video production) must not be blended into one average;
- Paired same-task data is required to see whether escalating thinking effort (`low → high → max`) actually pays off;
- Some subscriptions only work inside official agent harnesses, so you need both **model-controlled** comparisons (same agent) and **harness-controlled** comparisons (same model across agents).

`llm-eval-hub` lets you run comparative experiments inside your actual projects, collect telemetry uniformly, run blind judging by default, and aggregate long-term evidence into an actionable selection dashboard.

---

## Key Features

- **Decoupled Hub + CLI + Skill (no Orca lock-in)**: Orca Orchestration is recommended as the default automated runner, while manual multi-worktree setups and other orchestrators are first-class.
- **Physical Dual-Layer Privacy Separation**:
  - Sanitized metrics live in SQLite (`/data/hub.db`, with `namespace` reserved for future department RBAC);
  - Sensitive raw artifacts live as gzip blobs under `/data/artifacts/<expId>/` — omittable via `--metrics-only` and independently purgeable without losing leaderboard metrics;
  - `diffSummary` defaults ON, **`diffPatch` defaults OFF** (`--include-diff` to opt in), `thinkingTrace` defaults ON gzipped (`--no-thinking` to opt out).
- **Comparative-Only & Default Blind Judging**: Every experiment requires `runs.length >= 2`. `eval-hub prepare-judge` anonymizes candidates to `Candidate-A/B/C...` before scoring and `unblind` restores identities afterward.
- **Canonical Domains + 3-Mode Governance**: 10 built-in domains with versioned rubrics (never blended in main rankings). Orchestrators pick the closest canonical `domain` and may suggest `proposedDomain`. Default `review` mode safely ingests and queues suggestions for admin approval (`strict` and `auto` modes also supported).
- **Dual-Track Statistics**: Bayesian-regularized Bradley-Terry MLE (Elo) with deterministic Bootstrap 95% CIs, mean/median/floor/fail-rate, hard-check pass rate, strictly paired effort scaling curves with overthinking regression warnings, and Pareto frontiers.
- **Three Agent Slice Views & Decoupled Evaluations**: Toggle between *Same Agent*, *Compare Harness*, and *Combined Stack*. Evaluations are decoupled from runs so human calibration never overwrites original judge scores.
- **Bilingual (`zh-CN` / `en`) & Single-Container Self-Hosting**: One Docker image, one port (`3100`), one persistent volume (`/data`).

---

## Harness Capability Matrix (L1 / L2 / L3)

| Harness | Max Tier | Full Thinking | Reasoning Tokens | Model Latency | Cost | Adapter |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `pi` | **L3** | Yes | Yes | Yes | Yes | Built-in (+ Memorix hint) |
| `omp` | **L3** | Yes | Yes | Yes (+ TTFT) | Yes | Built-in |
| `codex` | **L2/L3** | When summarized | Version-dependent | Partial | Partial | Built-in |
| `claude-code` | **L2/L3** | Yes | Partial | Partial | Estimated | Built-in (+ Memorix hint) |
| `opencode` | **L2/L3** | Model-dependent | Partial | Partial | Yes | Built-in (read-only `opencode.db`) |
| `antigravity` / `deepseek-harness` / `zcode` / `kimi-code` / `cursor` / `minimax-code` / `generic` | **L1/L2** | Usually No | Usually No | Manual | Estimated | Generic git + metadata |

---

## Repository Layout

```text
llm-eval-hub/
├── packages/schema/      # Zod v1 schema, 10 domains/rubrics, stats engine, legacy HTML importer, offline export
├── packages/cli/         # eval-hub CLI (adapters, blind judging, validate, push, import-html)
├── apps/server/          # Node 24 + Hono + node:sqlite (WAL) API server + gzip artifact store
├── apps/web/             # React 19 + Vite + Tailwind v4 + ECharts + i18next dashboard
├── skills/eval-benchmark/# Standard benchmark Skill (isolation, rubrics, Orca & manual guides)
├── docs/design/          # Authoritative architecture doc
├── Dockerfile            # Single-container multi-stage build
└── docker-compose.yml    # LAN self-hosting compose file
```

---

## Quick Start

### Local Development

Requires `Node.js >= 22.5` (Node 24 recommended) and `pnpm 10+`.

```bash
pnpm install
pnpm build
pnpm dev
```

### Docker Self-Hosting

```bash
docker compose up -d --build
```

Open `http://<host>:3100`. All persistent state resides in `./data` (`hub.db` + `artifacts/`). Set `HUB_API_TOKEN` to require Bearer auth on mutating routes.

### CLI Workflow

```bash
node packages/cli/dist/bin.js adapters
node packages/cli/dist/bin.js import-html /path/to/report.html --push --server http://127.0.0.1:3100

node packages/cli/dist/bin.js init-spec --out spec.json
node packages/cli/dist/bin.js collect --spec spec.json --out ./eval-workspace
node packages/cli/dist/bin.js prepare-judge --dir ./eval-workspace
node packages/cli/dist/bin.js unblind --dir ./eval-workspace --judge-result ./eval-workspace/judge-result.json --out ./eval-workspace/eval-bundle.json
node packages/cli/dist/bin.js validate ./eval-workspace/eval-bundle.json
node packages/cli/dist/bin.js push ./eval-workspace/eval-bundle.json --server http://127.0.0.1:3100
```

---

## License

[MIT License](LICENSE)

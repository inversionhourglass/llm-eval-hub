# LLM Eval Hub

**An open-source, self-hosted evaluation hub and cross-project CLI/Skill for benchmarking LLMs × thinking effort levels × AI Agent harnesses on real-world tasks.**

[中文 README](README.md) · [Architecture Design](docs/design/architecture.md) · [Standard Benchmark Skill](skills/eval-benchmark/SKILL.md)

---

## Why `llm-eval-hub`?

Generic public leaderboards are often too broad to answer the real-world question facing individuals and teams: **"For my specific task, which model and thinking effort level should I use?"**

The reason is simple: actual output quality never depends on the model alone. **Your communication style (prompting habits), codebase complexity, locally installed Skills / MCP servers, and the AI Agent (Harness) you use** all significantly affect results. External scores detached from your real working environment naturally offer limited guidance.

Reliable model selection ultimately comes from **long-term evidence accumulated on your own real tasks**. Yet relying on gut feel while running a single model at a time makes it easy to be misled by lucky runs or recency bias. That is what `llm-eval-hub` is built to solve:

- **Grounded in your real setup**: Run same-task comparisons directly inside your own projects, prompting habits, and local Skills / MCP environment rather than synthetic benchmarks;
- **Domain-isolated accumulation**: Track different capability domains (backend refactoring, frontend UI, code review, video production, etc.) separately instead of blending them into a single average;
- **Clear thinking-effort ROI**: Use strictly paired same-task data to see the real gains and overthinking regression points across `low / medium / high / max`;
- **Separate model vs. agent gains**: Support both controlled model comparisons (same agent and environment) and harness comparisons across subscription-bound agents.

**When should you run a benchmark?** Beyond new model launches or team-wide evaluations, whenever you have **spare quota or subscription credits about to expire**, picking a real task at hand for a quick multi-model / multi-effort blind evaluation is a low-cost way to build **a practical selection radar tailored to you and your team**.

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
| `pi` | **L3** | Yes | Yes | Yes | Yes | Built-in |
| `omp` | **L3** | Yes | Yes | Yes (+ TTFT) | Yes | Built-in |
| `codex` | **L2/L3** | When summarized | Version-dependent | Partial | Partial | Built-in |
| `claude-code` | **L2/L3** | Yes | Partial | Partial | Estimated | Built-in |
| `opencode` | **L2/L3** | Model-dependent | Partial | Partial | Yes | Built-in (read-only `opencode.db`) |
| `antigravity` / `deepseek-harness` / `zcode` / `kimi-code` / `cursor` / `minimax-code` / `generic` | **L1/L2** | Usually No | Usually No | Manual | Estimated | Generic git + metadata |

> Note: Built-in L2/L3 adapters include generic heuristic detection for cross-agent/worktree shared-memory injections, hooks, and tool calls (e.g. Memorix, Mem0, OpenMemory, MCP memory servers) to assist purity auditing (`clean` / `partial-leak` / `tainted`).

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

Requires `Node.js >= 22.5` (Node 24 LTS recommended).

### 1. Local Personal Mode (Zero Docker, Recommended)

A single npm package bundles the CLI, local server, built web dashboard, and `eval-benchmark` skill. Data lives in `~/.llm-eval-hub/data` (100% identical layout to Docker `/data`):

```bash
npm install -g llm-eval-hub   # or pnpm add -g llm-eval-hub

# Install the bundled eval-benchmark Skill into detected local agent dirs
eval-hub install-skill

# Check environment health
eval-hub doctor

# Import a legacy HTML report (writes directly to ~/.llm-eval-hub/data even without a running server)
eval-hub import-html /path/to/report.html --push

# Auto-start local background Hub and open browser
eval-hub open
```

Lifecycle & update commands:

```bash
eval-hub start / stop / restart / status / logs
eval-hub update --check
eval-hub update
```

### 2. Team / LAN Docker Deployment (Prebuilt GHCR Images)

See [DEPLOY.md](DEPLOY.md). Uses `docker-compose.yml` + `docker-compose.{lan,prod}.yml` + `scripts/deploy/*.sh` to pull multi-arch GHCR images without cloning source code:

```bash
cp .env.example .env
chmod +x scripts/deploy/*.sh
./scripts/deploy/start.sh
```

Point teammates at the shared Hub:

```bash
eval-hub config set server http://<hub-host>:3100
eval-hub config set token <HUB_API_TOKEN>
```

### 3. Standard Benchmark CLI Flow

```bash
eval-hub adapters
eval-hub init-spec --out spec.json
eval-hub collect --spec spec.json --out ./eval-workspace
eval-hub prepare-judge --dir ./eval-workspace
eval-hub unblind --dir ./eval-workspace --judge-result ./eval-workspace/judge-result.json --out ./eval-workspace/eval-bundle.json
eval-hub validate ./eval-workspace/eval-bundle.json
eval-hub push ./eval-workspace/eval-bundle.json
```

### 4. Local Development from Source

```bash
pnpm install
pnpm build
pnpm dev
```

---

## License

[MIT License](LICENSE)

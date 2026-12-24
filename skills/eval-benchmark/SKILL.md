---
name: eval-benchmark
description: Run standardized, isolated, blind-judged comparative LLM × thinking-effort × AI-Agent benchmarks in any project and upload results to llm-eval-hub. Use when the user asks to benchmark multiple models, thinking levels, or agent harnesses on a real task.
---

# Standardized Comparative Benchmark Workflow (`eval-benchmark`)

Use this skill whenever benchmarking **2 or more comparative runs** (different models, thinking effort levels, or AI agent harnesses) on a real task and publishing results to `llm-eval-hub`.

## Core Rules

1. **Comparative Only**: Always configure at least 2 runs (`runs.length >= 2`). Never record a lone run.
2. **Disclose Harness Telemetry Tier Upfront**: Consult [`references/harnesses.md`](references/harnesses.md) (or run `eval-hub adapters`) and inform the user which L1/L2/L3 metrics each chosen agent can capture. Recommend `pi` / `omp` when deep thinking-process analysis is desired.
3. **Isolation Before Execution**: Complete [`references/isolation-checklist.md`](references/isolation-checklist.md) before dispatching runs to avoid cross-run contamination.
4. **Orchestrator Choice (No Lock-In)**:
   - Default recommended automated flow: **Orca Orchestration** — see [`references/orca-orchestration.md`](references/orca-orchestration.md).
   - Manual multi-worktree / scripts / other agents: see [`references/manual-and-other-runners.md`](references/manual-and-other-runners.md).
5. **Blind Judging by Default**: Always run `eval-hub prepare-judge` (without `--open`) so the judge scores anonymized `Candidate-A / B / C...`, then run `eval-hub unblind`.
6. **Privacy-Safe Upload Defaults**: `diffSummary` is ON by default; **`diffPatch` is OFF by default** (`--include-diff` only when explicitly requested); use `--no-thinking` or `--metrics-only` for high-confidentiality repositories.

## 5-Step Execution Loop

### Step 1 — Frame Experiment & Domain
- Pin a canonical `domain` from [`references/rubrics.md`](references/rubrics.md) (`backend`, `frontend`, `fullstack`, `code-review`, `debugging`, `architecture`, `testing`, `devops`, `media-creative`, `research-docs`).
- If none fits precisely, still pick the closest canonical `domain` AND optionally supply `proposedDomain` + `proposedDomainReason` (Hub defaults to `review` governance mode).
- Record orthogonal metadata: `complexity` (`S|M|L|XL`), `clarity` (`spec-clear|ambiguous`), `repoType` (`greenfield|brownfield|non-code`), `tags` (tech stack / domain keywords), `experimentMode` (`model-controlled | harness-controlled | matrix-mixed`), and `orchestrator`.

### Step 2 — Run Isolation Checklist
Verify every item in [`references/isolation-checklist.md`](references/isolation-checklist.md) before launching workers. Assign `purity` (`clean` | `partial-leak` | `tainted`) per run honestly based on observed facts (including automatic shared-memory contamination hints emitted by `eval-hub collect` for cross-agent/worktree memory tools, hooks, or MCP memory servers).

### Step 3 — Execute Comparative Runs
Give every run the **exact same zero-guidance prompt** from the same `baseCommit` (or identical task input for non-code tasks). Record `interactionMode` (`zero-touch` or `human-in-the-loop`).

### Step 4 — Collect & Blind-Judge
```bash
eval-hub collect --spec spec.json --out ./eval-workspace
eval-hub prepare-judge --dir ./eval-workspace
```
Have the judge evaluate `./eval-workspace/judge-packet/packet.json` (plus real test/lint outputs and local repo checks) strictly against the chosen domain's rubric in [`references/rubrics.md`](references/rubrics.md), writing `./eval-workspace/judge-result.json` with:
- `judge` (`agent`, `model`, `effortRaw`)
- `candidateScores` (`candidateId`, `totalScore`, `dimensionScores`, `subtitle`, `pros`, `cons`)
- `decisionMatrix` (technical choices & trade-offs with `warn` flags where risky)

Then unblind and assemble:
```bash
eval-hub unblind --dir ./eval-workspace --judge-result ./eval-workspace/judge-result.json --out ./eval-workspace/eval-bundle.json
```

### Step 5 — Validate & Push
```bash
eval-hub validate ./eval-workspace/eval-bundle.json
eval-hub push ./eval-workspace/eval-bundle.json --server http://<hub-host>:3100
```
Pass `--metrics-only`, `--no-thinking`, or `--include-diff` according to the repository's privacy policy.

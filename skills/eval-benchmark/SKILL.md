---
name: eval-benchmark
description: Run standardized, isolated, blind-judged comparative LLM × thinking-effort × AI-Agent benchmarks in any project and upload results to llm-eval-hub. Use when the user asks to benchmark multiple models, thinking levels, or agent harnesses on a real task.
---

# Standardized Comparative Benchmark Workflow (`eval-benchmark`)

Use this skill whenever benchmarking **2 or more comparative runs** (different models, thinking effort levels, or AI agent harnesses) on a real task and publishing results to `llm-eval-hub`.

## Core Rules

1. **No Silent Matrix Assumption (Blocking Gate)**: Never silently pick default models, thinking effort levels, or harnesses. Unless the user has already specified at least 2 concrete `Harness × Model × Thinking Effort` runs (`runs.length >= 2`), stop at **Step 0** and ask before creating worktrees or launching runs.
2. **Verify Current Harness Compatibility First**: Check whether the active Harness can execute the chosen benchmark path using [`references/orchestrators-and-compatibility.md`](references/orchestrators-and-compatibility.md). If unsupported or mismatched, stop and give concrete switch or fallback recommendations.
3. **Reuse Historical Config Only After Itemized Confirmation**: Check available memory tools (e.g., Memorix, Mem0, OpenMemory), local specs, or Hub history for similar prior `eval-benchmark` runs. If found, explicitly list every configuration item from that run and ask whether to reuse or adjust it. Keep this lookup strictly coordinator-side so workers stay isolated.
4. **Comparative Only**: Always configure at least 2 runs (`runs.length >= 2`). Never record a lone run.
5. **Disclose Harness Telemetry Tier Upfront**: Consult [`references/harnesses.md`](references/harnesses.md) (or run `eval-hub adapters`) and inform the user which L1/L2/L3 metrics each chosen agent can capture. Recommend `pi` / `omp` when deep thinking-process analysis is desired.
6. **Isolation Before Execution**: Complete [`references/isolation-checklist.md`](references/isolation-checklist.md) before dispatching runs to avoid cross-run contamination.
7. **Orchestrator Choice (No Lock-In)**:
   - Default recommended automated flow: **Orca Orchestration** — see [`references/orca-orchestration.md`](references/orca-orchestration.md).
   - Other native orchestrators, shell-driven coordinators, and compatibility checks — see [`references/orchestrators-and-compatibility.md`](references/orchestrators-and-compatibility.md).
   - Manual multi-worktree / scripts / other agents — see [`references/manual-and-other-runners.md`](references/manual-and-other-runners.md).
8. **Blind Judging by Default**: Always run `eval-hub prepare-judge` (without `--open`) so the judge scores anonymized `Candidate-A / B / C...`, then run `eval-hub unblind`.
9. **Privacy-Safe Upload Defaults**: `diffSummary` is ON by default; **`diffPatch` is OFF by default** (`--include-diff` only when explicitly requested); use `--no-thinking` or `--metrics-only` for high-confidentiality repositories.

## Execution Workflow

### Step 0 — Pre-Flight: Harness Check, History Lookup & Configuration Confirmation (Blocking Gate)
Complete all three checks **before** creating worktrees or dispatching any runs:

1. **0a. Detect Current Harness & Local Capabilities**
   - Identify the active Harness and classify it as **Tier A** (native multi-worktree/multi-agent orchestrator), **Tier B** (shell-capable coordinator driving `git worktree` + headless CLIs), or **Tier C** (unsupported / restricted) per [`references/orchestrators-and-compatibility.md`](references/orchestrators-and-compatibility.md).
   - When shell access is available, run `eval-hub doctor` and `eval-hub adapters`, and check whether `git`, `orca`, and headless worker CLIs (`pi`, `omp`, `codex`, `claude`, `opencode`, etc.) are available.
   - If the active Harness is **Tier C** or cannot satisfy the requested matrix (e.g., cross-harness or **L3** thinking traces inside an L2-only native harness), **stop and present the ranked recommendations** (Orca Orchestration, Tier A/B shell-capable Harness + external CLIs, or semi-automated manual multi-worktree mode).
2. **0b. Check Historical `eval-benchmark` Configurations** (coordinator-only, read-only)
   - Inspect any configured memory tool (e.g., Memorix, Mem0, OpenMemory), local `eval-workspace/spec.json` / `eval-bundle.json`, or reachable Hub history for a similar prior `eval-benchmark` on this repo or domain.
   - If a match is found, **explicitly enumerate every item** (source/date/title, each run's `Harness × Model × Thinking Effort` + L1/L2/L3 tier, `experimentMode`, `orchestrator`, `judge` + blind/open mode, `domain`, privacy flags, Hub target, and any unavailable CLI/tool flagged clearly) and ask whether to **reuse as-is**, **modify**, or **configure from scratch**.
   - Never expose prior run outputs, diffs, or conclusions to worker prompts.
3. **0c. Confirm Missing Parameters**
   - Whenever the user has not specified the comparative matrix (`Harness × Model × Thinking Effort`, `>= 2` runs) and has not confirmed reusing a historical configuration, explicitly ask the user to confirm:
     - **Comparative runs** (`Harness × Model × Thinking Effort`), showing detected local harnesses with their L1/L2/L3 telemetry tiers (recommend `pi` / `omp` for L3 deep thinking analysis)
     - **Execution path / orchestrator** (Orca, active Harness native orchestration, shell-driven headless CLIs, or manual multi-worktree)
     - **Judge configuration** (`agent`, `model`, `effort`)
     - **Upload destination & privacy policy** (local-first Hub vs remote `--server`, plus `--include-diff`, `--no-thinking`, or `--metrics-only` if needed)
   - Do **not** proceed to Steps 1–3 until the user confirms.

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
# Local-first Hub (auto-uses local server or local dataDir):
eval-hub push ./eval-workspace/eval-bundle.json
# Or push to a remote Hub:
eval-hub push ./eval-workspace/eval-bundle.json --server http://<hub-host>:3100
```
Pass `--metrics-only`, `--no-thinking`, or `--include-diff` according to the repository's privacy policy.

# Orchestrators, Harness Compatibility & Pre-Flight History Lookup

Before creating worktrees or launching any benchmark run, use this reference in **Step 0** to verify whether the active Harness can execute `eval-benchmark`, present viable alternatives when it cannot, and inspect prior benchmark configurations safely.

## 1. Current Harness & Local Environment Probe

Identify the active Harness hosting the coordinator session and verify three capabilities:
- **Native multi-worktree / multi-agent dispatch**: Can it spawn >= 2 isolated runs across different models, thinking efforts, or harnesses natively?
- **Shell / Git access**: Can it run `git worktree`, invoke local CLIs, and inspect project test/lint outputs?
- **Filesystem access to session logs**: Can it read local agent trace directories (e.g., `~/.pi/agent/sessions`, `~/.omp/agent/sessions`, `~/.codex/sessions`, `~/.claude/projects`, or `opencode.db`)?

When shell access is available, run these lightweight read-only probes:
```bash
eval-hub doctor     # Node >= 22.5, local/remote Hub status, detected agent log dirs, installed skills
eval-hub adapters   # Live L1/L2/L3 telemetry capability matrix
```
Also check availability of `git`, `orca`, and headless worker CLIs (e.g., `pi`, `omp`, `codex`, `claude`, `opencode`, `kimi`, `cursor`) on `PATH` using read-only commands (`command -v` on POSIX or `Get-Command` on PowerShell).

## 2. Three-Tier Execution Capability Classification

### Tier A — Native Multi-Worktree / Multi-Agent Orchestrator

| Harness / Orchestrator | Native Mechanism | Best Fit | Telemetry Notes |
| --- | --- | --- | --- |
| **Orca (`orca` CLI / Orca Orchestration)** *(Recommended default for cross-harness automation)* | Built-in worktree lifecycle, dispatches multiple external harnesses (Claude Code, Codex, Pi, OMP, OpenCode, etc.), task DAGs & supervision | `model-controlled`, `harness-controlled`, `matrix-mixed` | Inherits each worker harness's full adapter tier (L1–L3) |
| **Antigravity** | `invoke_subagent` (`workspace: "branch" \| "share"` + `Model`), `/swarm`, `run_workflow` | Same-harness multi-model comparisons; can also act as Tier B coordinator via shell for external CLIs / `orca` | Built-in subagents collect **L2** via `generic` adapter and are scoped to built-in models; use external `pi` / `omp` CLIs for **L3** |
| **Claude Code** | Subagents with `isolation: "worktree"` and Agent Teams | Same-harness model/effort comparisons; can also act as Tier B coordinator via Bash for external CLIs | Built-in `claude-code` adapter (**L2/L3**) |
| **OpenCode** | Multi-provider/multi-model support + subagents + `opencode run -m <provider/model>` | Cross-provider `model-controlled` runs (pair with `git worktree` for isolation) | Built-in read-only `opencode.db` adapter (**L2/L3**) |
| **Codex App / Codex CLI** | Codex App parallel git worktree threads across models & reasoning efforts; CLI headless `codex exec` | OpenAI model × thinking-effort comparisons; CLI can act as Tier B coordinator | Built-in `codex` adapter (**L2/L3**) |
| **Pi / OMP (`oh-my-pi`)** | Multi-provider, fine-grained thinking effort, headless batch invocation; `omp` adds subagents/tasks | Deep thinking-process analysis (`model-controlled` recommended) | Built-in **L3** adapters (`~/.pi/agent/sessions`, `~/.omp/agent/sessions`) |
| **Cursor** | Parallel Agents / Best-of-N across git worktrees and multiple models | GUI-driven rapid multi-model comparisons | **L2** via `generic` adapter (less scriptable for end-to-end automation) |

### Tier B — Shell-Capable Coordinator (`git worktree` + Headless CLI Spawning)

Any CLI or IDE harness with full shell, git, and local filesystem permissions (e.g., Claude Code, Codex CLI, OpenCode, Antigravity, Pi, OMP, Kimi Code, ZCode) can orchestrate comparative runs even without a native multi-model runner:
1. Create one isolated `git worktree` per run from the exact same `baseCommit`.
2. Invoke installed headless worker CLIs non-interactively inside each worktree (e.g., `pi -p`, `omp`, `codex exec`, `claude -p`, `opencode run`).
3. Collect session logs, test/lint outputs, and git diffs via `eval-hub collect` → `prepare-judge` → `unblind` → `push`.

### Tier C — Unsupported / Restricted Environment

Treat the active Harness as **unsupported for automated execution** when any of these holds:
- Web-only chat or environment without shell, git, or local filesystem access.
- Strict sandbox blocking `git worktree` creation, subprocess spawning, or reading local agent session logs.
- Single-model closed harness with neither native multi-worktree/multi-model dispatch nor any accessible external headless worker CLI.

## 3. Capability-Mismatch & Unsupported Fallback Recommendations

If the environment is **Tier C**, or if the user's requested matrix exceeds what the current Harness can natively run (for example, cross-harness comparison or **L3** full thinking traces inside an L2-only native harness), **stop before creating worktrees** and present these three ranked options:

1. **Switch to Orca Orchestration** *(Recommended for automated cross-harness execution)* — see [`orca-orchestration.md`](orca-orchestration.md).
2. **Switch to a Tier A / Tier B shell-capable Harness** (e.g., Antigravity, Claude Code, OpenCode, Codex CLI) paired with installed external headless CLIs. Recommend **`pi`** or **`omp`** when deep L3 thinking-process analysis is desired.
3. **Fall back to Semi-Automated / Manual Multi-Worktree Mode** — see [`manual-and-other-runners.md`](manual-and-other-runners.md): the current agent freezes `baseCommit` and generates the exact zero-guidance prompt, `git worktree add` commands, and `spec.json` template; the user runs the agents externally and returns for `eval-hub collect` → blind judging → `unblind` → `push`.

## 4. Historical Configuration Lookup & Mandatory Confirmation Format

During Step 0 (coordinator pre-flight only), check read-only sources for prior similar `eval-benchmark` runs on the same repository, task type, or domain:
1. **Available memory tools** in the active environment (vendor-neutral — e.g., Memorix, Mem0, OpenMemory, or local workspace notes) for previous benchmark configurations.
2. **Local workspace artifacts** such as an existing `eval-workspace/spec.json` or `eval-bundle.json`.
3. **Hub history** (local Hub or configured remote `--server`), when reachable.

> **Strict Coordinator/Worker Isolation Boundary**: Historical lookup is strictly for retrieving *experiment configuration metadata* during coordinator Step 0. Never inject prior run outputs, diffs, scores, or conclusions into worker prompts or shared worker memory. Workers must still obey [`isolation-checklist.md`](isolation-checklist.md).

Whenever a similar historical `eval-benchmark` is found, **explicitly enumerate every configuration item below** and ask the user whether to reuse it as-is, modify specific items, or configure from scratch:

- **Source & Reference**: Where the config was found (memory entry / local file / Hub experiment), date, and prior experiment title
- **Comparative Matrix**: Each run's `Harness × Model × Thinking Effort` + telemetry tier (`L1` / `L2` / `L3`)
- **`experimentMode`**: `model-controlled` | `harness-controlled` | `matrix-mixed`
- **`orchestrator` / Execution Path**: e.g., Orca, native subagents, shell-driven headless CLIs, or manual worktrees
- **`judge` & Mode**: `agent`, `model`, `effortRaw`, and judging mode (`blind` default vs `open`)
- **`domain` & Metadata**: canonical `domain` (plus `complexity`, `repoType` if recorded)
- **Privacy & Upload Policy**: `diffSummary` (default ON), `diffPatch` (default OFF / `--include-diff`), `thinkingTrace` (default ON / `--no-thinking`), `--metrics-only`, and Hub destination (local-first vs remote `--server`)
- **Unavailable / Stale Items**: Explicitly flag any previously used CLI, harness, or server that is missing or unreachable in the current environment — never silently substitute it.

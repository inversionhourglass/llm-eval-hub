# Recommended Automated Runner: Orca Orchestration

Orca Orchestration is a convenient, **recommended** (not mandatory) way to run parallel isolated worktrees with a coordinator agent and multiple worker agents.

## Typical Flow

1. Choose a strong coordinator model (e.g. Antigravity / Claude / Codex) and record it in `experiment.orchestrator`.
2. Pin `baseCommit` in your target repository and spawn one isolated Orca worktree worker per `(model, effort)` or `(harness, model, effort)` cell.
3. Send the exact same task prompt to each worker with explicit instructions not to ask follow-up questions (`zero-touch`) and not to inspect sibling worktrees or write/read benchmark observations in shared memory.
4. Once all workers commit cleanly:
   - Run the project's build/test/lint checks per worktree to fill `hardChecks`.
   - Point `spec.json` at each worker's `worktreePath` and session log file (`logPath`).
   - Run `eval-hub collect` → `eval-hub prepare-judge` → judge writes `judge-result.json` → `eval-hub unblind` → `eval-hub push`.
5. Keep `experimentMode` accurate:
   - `model-controlled` when every worker runs inside the same harness (e.g. `pi`).
   - `harness-controlled` when comparing the same model across different harnesses.
   - `matrix-mixed` when both vary.

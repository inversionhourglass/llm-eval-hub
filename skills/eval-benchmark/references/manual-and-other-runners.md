# Manual Multi-Worktree & Other Orchestrators

`llm-eval-hub` does NOT lock you into Orca Orchestration. Any runner producing comparable outputs and a valid `EvalBundleV1` works identically.

> See [`orchestrators-and-compatibility.md`](orchestrators-and-compatibility.md) for the full compatibility matrix of other native multi-worktree / multi-agent Harnesses (Antigravity, Claude Code, OpenCode, Codex, Pi/OMP, Cursor), shell-driven coordinator execution of headless CLIs across `git worktree`s, and the semi-automated handoff flow when the active Harness is Tier C (restricted/unsupported).

## Manual Git Worktree Setup

```bash
BASE=$(git rev-parse --short HEAD)
git worktree add ../wt-run-a -b bench/run-a "$BASE"
git worktree add ../wt-run-b -b bench/run-b "$BASE"
```

Run your chosen agents (Codex CLI, Claude Code, OpenCode, Antigravity, DeepSeek Harness, ZCode, Kimi Code, Cursor, MiniMax Code, etc.) sequentially or in parallel inside `../wt-run-a` and `../wt-run-b` using the exact same prompt.

For harnesses without a built-in trace parser, create a small metadata JSON per run:
```json
{
  "harness": "antigravity",
  "rawModelId": "model-name",
  "effortRaw": "high",
  "wallClockSec": 720,
  "autoPurityHints": []
}
```
Pass it as `logPath` with `"harness": "generic"` (or the agent name) in `spec.json`. `eval-hub collect` will gather git diff stats automatically and gracefully degrade telemetry to L1/L2.

## Other Orchestration Tools
Shell scripts, tmux panes, CI matrices, or multi-agent frameworks can all feed `eval-hub collect` → `prepare-judge` → `unblind` → `push` as long as they satisfy the isolation checklist and `runs.length >= 2`.

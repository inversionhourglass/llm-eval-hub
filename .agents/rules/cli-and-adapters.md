# Rule: CLI, Trace Adapters & Blind Judging (`packages/cli`)

- **Read-Only Source Access**: Adapters MUST open agent session logs (`.jsonl`, `opencode.db`) and user git repos strictly read-only. Never mutate or delete user session files.
- **Plugin-Style Adapter Interface**: Every adapter implements `TraceAdapter` (`id`, `name`, `maxTelemetryTier`, `detect`, `parse`) and returns normalized L1/L2/L3 telemetry, optional `thinkingTurns`, and `autoPurityHints`.
- **Automatic Contamination Hints**: Apply tool-agnostic heuristic detection for cross-agent/worktree shared-memory injections, hooks, and tool calls (e.g. Memorix, Mem0, OpenMemory, MCP memory servers — never bound to a single tool) and emit `autoPurityHints` so operators accurately classify `clean` / `partial-leak` / `tainted`.
- **Default Upload Privacy Policy**:
  - `diffSummary`: included by default.
  - `diffPatch`: **excluded by default** (`includeDiffPatch: false`); only emit when `--include-diff` is passed.
  - `thinkingTrace`: included by default (gzipped on upload); opt-out via `--no-thinking` or `--metrics-only`.
- **Blind Judging Default-ON**: `prepare-judge` defaults to blind mode — shuffle candidate order, assign `Candidate-A/B/C...`, scrub model/effort/worktree identifiers from packet summaries and paths, and keep `blind-map.json` local until `unblind` reconstructs the validated `EvalBundleV1`.
- **Real Format Fidelity**: Keep fixture tests under `packages/cli/test/fixtures/` matching real observed log shapes without leaking private business content.

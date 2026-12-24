# Pre-Run Isolation & Anti-Contamination Checklist

Complete these checks before launching any comparative benchmark:

1. **Identical Starting Snapshot**:
   - Every run starts from the exact same `baseCommit` in its own isolated git worktree / copy.
   - No pre-existing edits, untracked files, or solution branches visible.
2. **Dependencies Pre-Warmed**:
   - Pre-install dependencies (`node_modules`, `.venv`, etc.) or symlink cleanly so workers do not inspect sibling worktrees to troubleshoot missing packages.
3. **Global / Shared Memory Isolation**:
   - Disable or isolate cross-agent / cross-worktree global memory tools (e.g. Memorix, Mem0, OpenMemory, Graphiti, MCP memory servers, IDE global memory caches, shared vector DBs, shared scratch notes) during the benchmark window so Batch 2 runs cannot read Batch 1 outputs.
   - If a run cannot avoid shared memory hooks or tools, explicitly review `eval-hub collect`'s `autoPurityHints` (best-effort heuristic) alongside the session trace and classify purity honestly.
4. **Identical Zero-Guidance Prompt**:
   - Send the exact same prompt verbatim to all runs.
   - Forbid interactive follow-up (`zero-touch`), or record `human-in-the-loop` and count `humanInterventions` if guidance is given.
5. **Neutral Worktree Naming**:
   - Prefer neutral folder names or rely on `eval-hub prepare-judge` (blind mode default-ON) to scrub identifiers before judging.

## Purity Classification
- `clean`: Zero exposure to prior runs or sibling worktrees.
- `partial-leak`: Saw a hint/title/sibling directory (e.g. troubleshooting `node_modules`) but explicitly avoided reading prior solution details.
- `tainted`: Read prior run solution memories, diffs, or conclusions during execution. Excluded from Hub rankings by default.

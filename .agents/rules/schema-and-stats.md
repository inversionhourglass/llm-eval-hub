# Rule: Schema & Statistical Engine (`packages/schema`)

- **Single Source of Truth**: All protocol types, Zod schemas, built-in domains/rubrics, Harness Capability Matrix, normalizers, stats algorithms, legacy HTML parser, and offline HTML exporters live here so `cli`, `server`, and `web` never duplicate definitions.
- **Comparative Invariant**: `EvalBundleV1Schema` MUST enforce `runs.length >= 2`, unique `run.id` values, and valid `runScore.runId` references.
- **Graceful Degradation (L1/L2/L3)**: Only core metadata, `domain`, `harness`, `rawModelId`, `effortRaw`, `status`, `purity`, and `runScores` are strictly required. Telemetry fields (`wallClockSec`, `modelDurationSec`, tokens, costs, tool counts, thinking metrics) remain optional.
- **Pure Statistical Functions**: Keep all stats pure and deterministic:
  - Bradley-Terry MLE uses weak Bayesian regularization (dummy anchor opponent) to avoid divergence for undefeated/winless entities.
  - Bootstrap 95% confidence intervals use a fixed-seed PRNG (Mulberry32) so tests and snapshots are reproducible.
  - Paired effort scaling MUST only pair runs sharing `(experimentId, canonicalModelId, provider, harness)` with distinct `effortTier` values.
  - Default leaderboard and profile aggregation MUST distinguish `(canonicalModelId, provider)`; `mergeProviders: true` is strictly an opt-in aggregation view and never mutates stored `provider` metadata.
- **Sanitized Export**: `renderExperimentHtml(..., { sanitized: true })` MUST omit `rawPrompt`, `thinkingTurns`, and `diffPatch`.
- **Verification**: Add Vitest coverage for every schema rule, normalizer edge case, and statistical invariant.

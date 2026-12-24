# AGENTS.md — `llm-eval-hub`

`llm-eval-hub` is an open-source, self-hosted hub and cross-project CLI/Skill for benchmarking **LLMs × thinking effort levels × AI Agent harnesses** on real-world engineering tasks.

## Monorepo Map

| Path | Responsibility |
| --- | --- |
| `packages/schema` | Shared Zod v1 protocol, 10 default domains/rubrics, Harness Capability Matrix, normalization, Bradley-Terry Elo & paired effort-scaling engine, legacy HTML parser, offline HTML exporter |
| `packages/cli` | `eval-hub` CLI: pluggable L1/L2/L3 trace adapters (`pi`, `omp`, `codex`, `claude-code`, `opencode`, `generic`), default blind-judging pack/unblind, privacy-filtered upload, HTML importer |
| `apps/server` | Hono + Node 24 `node:sqlite` (WAL) API server + gzip artifact blob store + SPA static hosting |
| `apps/web` | React 19 + Vite + Tailwind v4 + ECharts + `i18next` (`zh-CN` default / `en`) 5-view dashboard |
| `skills/eval-benchmark` | Vendor-neutral benchmark orchestration Skill (recommends Orca Orchestration, supports manual/other runners) |
| `docs/design/architecture.md` | Single Source of Truth for system design and finalized decisions |

## Hard Global Invariants

1. **Strict TypeScript**: `strict: true`; NO `any`, NO `as any`, NO `@ts-ignore`. Narrow `unknown` with Zod.
2. **Zero-Native SQLite**: Use Node 24 built-in `node:sqlite` (`DatabaseSync`). Do NOT add `better-sqlite3`.
3. **Dual-Layer Privacy Separation**: Sanitized metrics live in `/data/hub.db`; raw prompts, thinking traces, and optional diffs live in gzipped files under `/data/artifacts/<expId>/`. Never store raw traces/patches in SQLite.
4. **Default Privacy Policy**: `diffSummary` defaults ON; `diffPatch` defaults **OFF**; `thinkingTrace` defaults ON (gzipped, opt-out via `--no-thinking` or `--metrics-only`).
5. **Comparative Benchmarks Only**: Every experiment MUST have `runs.length >= 2`. Reject single-run ingests.
6. **Domain Isolation & Decoupled Evaluations**: Never mix different canonical domains in the primary leaderboard. Keep `runs` and `evaluations` decoupled so human calibration never overwrites original judge scores.
7. **Bilingual Parity**: Every user-facing string in `apps/web` MUST exist in both `zh-CN` and `en`. Never commit `/data/`, `*.db`, `*.gz`, or `.env`.
8. **Storage & Migration Disclosure**: Whenever a change touches SQLite schema/data semantics, `hub_settings`, or `/data/artifacts/` layout, explicitly notify the developer in the response whether existing persisted data is affected and provide concrete migration/backfill guidance (or confirm zero-migration backward compatibility).

## Standard Commands

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

## Progressive Disclosure Rule Routing

Before modifying a subsystem, read **only** the matching rule file(s):

| Scope / Path | Read First |
| --- | --- |
| Overview / unfamiliar task | [`.agents/rules/README.md`](.agents/rules/README.md) & [`docs/design/architecture.md`](docs/design/architecture.md) |
| `packages/schema/**` | [`.agents/rules/schema-and-stats.md`](.agents/rules/schema-and-stats.md) |
| `apps/server/**`, `Dockerfile` | [`.agents/rules/backend-and-storage.md`](.agents/rules/backend-and-storage.md) |
| `packages/cli/**` | [`.agents/rules/cli-and-adapters.md`](.agents/rules/cli-and-adapters.md) |
| `apps/web/**` | [`.agents/rules/frontend-and-i18n.md`](.agents/rules/frontend-and-i18n.md) |
| `README*.md`, `skills/**`, releases | [`.agents/rules/docs-and-release.md`](.agents/rules/docs-and-release.md) |

# Rule: Backend & Dual-Layer Storage (`apps/server`)

- **Zero-Native SQLite**: Use Node 24 built-in `node:sqlite` (`DatabaseSync`) with `PRAGMA journal_mode = WAL`, `foreign_keys = ON`, and `busy_timeout = 5000`. Keep SQL in numbered idempotent migrations (`src/db/migrations/`).
- **Physical Privacy Separation**:
  - SQLite (`<DATA_DIR>/hub.db`) stores ONLY sanitized metrics, structured hard checks, evaluations, taxonomy, aliases, pricing, and settings.
  - Gzip blobs (`<DATA_DIR>/artifacts/<experimentId>/...`) store `prompt.txt.gz`, `thinking.json.gz`, `diff-summary.json.gz`, optional `diff.patch.gz`, and optional `attachments.json.gz`.
  - `DELETE /api/experiments/:id/artifacts` MUST purge only the blob directory and clear artifact flags while keeping all SQLite metrics/scores intact.
- **Namespace Readiness**: Every experiment row carries `namespace` (default `'default'`) to support future team/department RBAC without migrations.
- **Domain Governance Modes**:
  - `strict`: Always route under canonical `domain`; keep `proposedDomain` text for audit only.
  - `review` (default): Always succeed under canonical `domain`; record novel `proposedDomain` as `pending` in `domain_proposals`.
  - `auto`: Auto-create missing `proposedDomain` inheriting the fallback domain's rubric and route the experiment there.
- **Decoupled Evaluations**: Adding a `human-calibrated` or secondary `llm-judge` evaluation MUST preserve prior evaluations untouched and update `is_primary` explicitly.
- **Optional Write Protection**: If `HUB_API_TOKEN` is configured, require `Authorization: Bearer <token>` on all mutating routes (`POST/PUT/PATCH/DELETE`).
- **Path Safety**: Validate `experimentId` and `runKey` before constructing filesystem paths under `artifacts/` to prevent path traversal.
- **Storage & Migration Disclosure**: Any change affecting SQLite DDL/migrations, persisted column formats (e.g. timestamps, JSON payloads), `hub_settings` keys, or `/data/artifacts/` file layout MUST be called out explicitly to the developer in the final summary—stating (a) what storage layer changed, (b) whether existing `/data/` records remain backward-compatible, and (c) exact idempotent migration/backfill steps if action is required.

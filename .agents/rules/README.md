# `.agents/rules` — Subsystem Rules Index

Keep `AGENTS.md` lean. Load only the rule document matching the area you are changing:

1. [`schema-and-stats.md`](schema-and-stats.md) — `EvalBundleV1`, 10 built-in domains/rubrics, effort/alias/cost normalization, Bradley-Terry Elo + Bootstrap CI, paired effort scaling, offline HTML export.
2. [`backend-and-storage.md`](backend-and-storage.md) — `node:sqlite` WAL migrations, physical separation between metrics DB and gzip artifact store, domain governance modes (`strict` / `review` / `auto`), Hono API contracts.
3. [`cli-and-adapters.md`](cli-and-adapters.md) — `TraceAdapter` L1/L2/L3 graceful degradation, verified local agent log formats, blind-judging anonymization/unblind invariants, default upload privacy flags.
4. [`frontend-and-i18n.md`](frontend-and-i18n.md) — 5-view dashboard structure, domain isolation, ECharts dark telemetry theme, mandatory `zh-CN` / `en` key parity.
5. [`docs-and-release.md`](docs-and-release.md) — Bilingual README sync, vendor-neutral Skill maintenance, single-container Docker contract, commit hygiene.

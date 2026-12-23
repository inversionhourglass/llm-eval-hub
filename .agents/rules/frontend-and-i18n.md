# Rule: Frontend & Bilingual i18n (`apps/web`)

- **Mandatory Bilingual Parity**: Every visible UI label, chart axis/tooltip, badge, empty state, and confirmation message MUST use `i18next` (`t(...)`) and exist in BOTH `src/i18n/zh-CN.ts` (default) and `src/i18n/en.ts`. Keep the parity unit test passing.
- **Domain Isolation**: Primary leaderboards and recommendation cards MUST stay scoped to a single canonical `domain` at a time. The cross-domain strip may summarize each domain's #1 independently but must never compute a blended score across domains.
- **Transparency Warnings**: Always display prominent banners when the active slice contains mixed judge models or `tainted` runs, and show sample-size confidence badges alongside Elo ratings.
- **Optional Sensitive Views**: Only render the Git Diff accordion when `hasDiffPatch === true`. Show a clean empty/purged state when `thinkingTrace` is unavailable (e.g., L1/L2 harness or purged artifacts).
- **Visual System**: Deep dark engineering telemetry palette (`#0b1120` canvas, `#111827` surface, `#38bdf8` sky, `#818cf8` indigo, `#34d399` emerald, `#fbbf24` amber, `#fb7185` rose) with `tabular-nums` for all numeric columns.
- **Chart Hygiene**: Always dispose ECharts instances cleanly on unmount and resize smoothly via `ResizeObserver`.

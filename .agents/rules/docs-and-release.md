# Rule: Docs, Skill & Release (`README*.md`, `skills/**`, `Dockerfile`)

- **Bilingual Docs**: Keep `README.md` (Chinese) and `README.en.md` (English) aligned on architecture, CLI flags, Harness Capability Matrix, and Docker usage.
- **No Orchestrator Lock-In**: In `skills/eval-benchmark/`, recommend Orca Orchestration as the default automated option while always maintaining clear instructions for manual multi-worktree runs and other orchestrators.
- **Single-Container Contract**:
  - Exposed port: `3100`
  - Single persistent volume: `/data` (holding `hub.db` and `artifacts/`)
  - Health endpoint: `GET /api/health`
  - Environment overrides: `PORT`, `DATA_DIR`, `HUB_API_TOKEN`, `WEB_DIST_DIR`
- **Commit Conventions**: Use concise Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `test:`) on the `dev` branch. Never commit `/data`, SQLite files, gzipped blobs, or real user session logs.

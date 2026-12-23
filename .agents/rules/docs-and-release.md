# Rule: Docs, Skill & Release (`README*.md`, `skills/**`, `Dockerfile`, `.github/workflows/**`)

- **Bilingual Docs**: Keep `README.md` (Chinese) and `README.en.md` (English) aligned on architecture, CLI flags, Harness Capability Matrix, and Docker/local usage.
- **No Orchestrator Lock-In**: In `skills/eval-benchmark/`, recommend Orca Orchestration as the default automated option while always maintaining clear instructions for manual multi-worktree runs and other orchestrators.
- **Single-Package Distribution**: `packages/cli` publishes as `llm-eval-hub` (`bin: eval-hub`), bundling `@llm-eval-hub/schema`, `@llm-eval-hub/server`, `apps/web/dist`, and `skills/eval-benchmark` via `esbuild` with ZERO `workspace:*` runtime dependencies.
- **Version Lockstep**: Bump versions exclusively via `pnpm version:sync <semver>` so root, `schema`, `cli`, `server`, and `web` stay in sync.
- **Two-Stage GHCR Release Contract**:
  - `prerelease.yml` on `dev` push gates on `typecheck && lint && build && test` and pushes `:<version>-<sha>` + `:prerelease`.
  - `release.yml` on `v*` tag verifies version match and promotes the tested RC image by retag (`docker buildx imagetools create`), never rebuilds.
  - `scripts/deploy/stop.sh` MUST never pass `-v` / `--volumes`.
- **Single-Container Contract**: Exposed port `3100`, single persistent volume `/data`, health endpoint `GET /api/health`.
- **Commit Conventions**: Use concise Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `test:`) on the `dev` branch. Never commit `/data`, SQLite files, gzipped blobs, or real user session logs.

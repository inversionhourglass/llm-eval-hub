# Rule: Docs, Skill & Release (`README*.md`, `skills/**`, `Dockerfile`, `.github/workflows/**`)

- **Bilingual Docs**: Keep `README.md` (Chinese) and `README.en.md` (English) aligned on architecture, CLI flags, Harness Capability Matrix, and Docker/local usage.
- **No Orchestrator Lock-In**: In `skills/eval-benchmark/`, recommend Orca Orchestration as the default automated option while always maintaining clear instructions for manual multi-worktree runs and other orchestrators.
- **No Memory-Tool Lock-In**: Keep docs, rules, skills, and adapter contamination hints generalized for any cross-agent/worktree global memory tool; cite specific tools (e.g. Memorix, Mem0, OpenMemory) only as examples.
- **Single-Package Distribution**: `packages/cli` publishes as `llm-eval-hub` (`bin: eval-hub`), bundling `@llm-eval-hub/schema`, `@llm-eval-hub/server`, `apps/web/dist`, and `skills/eval-benchmark` via `esbuild` with ZERO `workspace:*` runtime dependencies.
- **Version Lockstep**: Bump versions exclusively via `pnpm version:sync <semver>` so root, `schema`, `cli`, `server`, and `web` stay in sync.
- **Unified Tag-Driven Release Contract**:
  - `ci.yml` on `dev` push / PR gates on `typecheck && lint && build && test` without pushing Docker images or npm packages.
  - `release.yml` on `v*` tag validates SemVer & 5-package lockstep versions, runs full checks, builds & pushes multi-arch GHCR images, publishes `llm-eval-hub` to npm via OIDC Trusted Publishing (no static npm token secret), and creates a GitHub Release.
  - Prerelease tags (`v*-*`, e.g. `v0.2.0-rc.1`) publish Docker `:<version>` + `:prerelease`, npm `--tag next`, and GitHub Pre-release without touching `:latest` / npm `latest`.
  - Stable tags (`vX.Y.Z`) publish Docker `:<version>` + `:<X.Y>` + `:latest`, npm `latest`, and GitHub Release.
  - `scripts/deploy/stop.sh` MUST never pass `-v` / `--volumes`.
- **Single-Container Contract**: Exposed port `3100`, single persistent volume `/data`, health endpoint `GET /api/health`.
- **Commit Conventions**: Use concise Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `test:`) on the `dev` branch. Never commit `/data`, SQLite files, gzipped blobs, or real user session logs.

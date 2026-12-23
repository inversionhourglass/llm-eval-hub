# `llm-eval-hub` 部署与发版手册

本项目提供 **个人零 Docker 本地模式** 与 **团队 GHCR 容器化模式** 两条完全兼容的部署路径，二者数据目录结构（`hub.db` + `artifacts/`）100% 一致，可无损迁移。

---

## 一、个人本地模式（零 Docker，推荐大多数个人用户）

要求：`Node.js >= 22.5.0`（推荐 Node 24 LTS）。

```bash
npm install -g llm-eval-hub   # 或 pnpm add -g llm-eval-hub

# 安装标准评测 Skill 到本机 Agent 目录（如 ~/.agents/skills、~/.gemini/config/skills、~/.claude/skills）
eval-hub install-skill

# 环境体检
eval-hub doctor

# 直接入库（即使本地服务未启动也会直接写入 ~/.llm-eval-hub/data）
eval-hub push ./eval-bundle.json

# 一键拉起后台服务并打开浏览器
eval-hub open
```

常用运维命令：

```bash
eval-hub start --port 3100            # 后台启动（仅本机 127.0.0.1）
eval-hub start --host 0.0.0.0 --token <secret>  # 临时开放给局域网
eval-hub status                       # 查看运行状态与健康检查
eval-hub logs -n 100                  # 查看服务日志
eval-hub restart                      # 重启本地服务
eval-hub stop                         # 停止服务（保留全部数据）
eval-hub update --check               # 检查 CLI 更新
eval-hub update                       # 自动升级全局包并重启运行中的本地服务
```

---

## 二、团队局域网 / 服务器部署（拉取预构建 GHCR 镜像，无需源码）

部署机只需准备以下文件（无需 clone 完整仓库）：

- `docker-compose.yml`
- `docker-compose.lan.yml`（或 `docker-compose.prod.yml`）
- `scripts/deploy/*.sh`
- `.env`（复制自 `.env.example`）

### 1. 初始化配置

```bash
cp .env.example .env
chmod +x scripts/deploy/*.sh
```

- **测试/局域网机 (`lan`)**：在 `.env` 设置 `DEPLOY_PROFILE=lan`、`SERVER_IMAGE=ghcr.io/inversionhourglass/llm-eval-hub:prerelease`（跟踪最新预发 tag，如 `v0.2.0-rc.1`）
- **正式/线上机 (`prod`，默认)**：在 `.env` 设置 `DEPLOY_PROFILE=prod`、`SERVER_IMAGE=ghcr.io/inversionhourglass/llm-eval-hub:0.1.0`；若宿主机已有 Nginx/Caddy 反代，同时设置 `BIND_HOST=127.0.0.1`

### 2. 启动、更新与回滚

```bash
./scripts/deploy/start.sh               # 拉取镜像 + 启动 + 健康检查
./scripts/deploy/update.sh              # 更新当前标签（lan 机拉最新预发 tag 对应的 prerelease）
./scripts/deploy/update.sh 0.2.0        # 钉死版本号并写回 .env（prod 推荐）
./scripts/deploy/update.sh 0.1.0        # 回滚到旧版本
./scripts/deploy/status.sh              # 状态与健康检查
./scripts/deploy/logs.sh app            # 跟踪日志
./scripts/deploy/stop.sh                # 停止容器（绝不删除 ./data 数据卷）
```

### 3. 团队成员接入远程 Hub

```bash
eval-hub config set server http://<hub-host>:3100
eval-hub config set token <HUB_API_TOKEN>   # 若服务端配置了令牌
eval-hub push ./eval-bundle.json            # 自动走远程推送
```

---

## 三、本地数据迁移到 Docker

两套模式的数据目录完全一致：将 `~/.llm-eval-hub/data/` 完整复制到 Docker 部署机的 `./data/` 后启动容器即可（先停止旧进程确保 SQLite WAL 已落盘）。

---

## 四、本地源码自构建 Docker（离线或开发调试）

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

---

## 五、维护者发版流程（统一 Tag 驱动 + OIDC 无密钥发布）

1. **推送 `dev` 分支 / 提交 PR**：仅触发 `.github/workflows/ci.yml`，快速运行 `typecheck`、`lint`、`build`、`test` 门禁（不构建 Docker 镜像，也不发布 npm 包）。
2. **发布预发版（例如 `0.2.0-rc.1`）**：
   ```bash
   pnpm version:sync 0.2.0-rc.1
   git add -A && git commit -m "chore: bump version to 0.2.0-rc.1"
   git push origin dev
   git tag v0.2.0-rc.1
   git push origin v0.2.0-rc.1
   ```
   `.github/workflows/release.yml` 会校验 SemVer 与 5 个 workspace `package.json` 版本一致，通过门禁后同步发布：
   - Docker 多架构镜像：`ghcr.io/inversionhourglass/llm-eval-hub:0.2.0-rc.1`、`:prerelease`（**不覆盖** `:latest`）
   - npm 包：`llm-eval-hub@0.2.0-rc.1`（`--tag next`，安装方式：`npm install -g llm-eval-hub@next`，**不覆盖** npm `latest`）
   - GitHub Pre-release（附带 `llm-eval-hub-0.2.0-rc.1.tgz`）
3. **发布正式版（例如 `0.2.0`）**：
   ```bash
   pnpm version:sync 0.2.0
   git add -A && git commit -m "chore: bump version to 0.2.0"
   git push origin dev
   git tag v0.2.0
   git push origin v0.2.0
   ```
   `.github/workflows/release.yml` 会同步发布：
   - Docker 多架构镜像：`ghcr.io/inversionhourglass/llm-eval-hub:0.2.0`、`:0.2`、`:latest`
   - npm 包：`llm-eval-hub@0.2.0`（`--tag latest`）
   - GitHub Release（附带 `llm-eval-hub-0.2.0.tgz`）

> **一次性配置提示**：
> - GitHub：确保 `Settings → Actions → General → Workflow permissions` 允许 `Read and write permissions`（用于推 GHCR 与创建 Release）。
> - npm：使用 **Trusted Publishing (OIDC)**，在 `https://www.npmjs.com/package/llm-eval-hub/access` 绑定 GitHub Actions 仓库 `inversionhourglass/llm-eval-hub`、workflow `release.yml`，勾选 `Allow npm publish` 与 `Allow npm dist-tag`，并将 **Publishing access** 设为 `Require two-factor authentication and disallow bypass 2fa tokens`。无需在 GitHub Secrets 中配置任何 npm Token。

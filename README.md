# LLM Eval Hub

**开源、可自托管的「大模型 × 思考强度 × AI Agent/Harness」实战评测中心与跨项目采集工具链。**

[English README](README.en.md) · [架构设计文档](docs/design/architecture.md) · [标准评测 Skill](skills/eval-benchmark/SKILL.md)

---

## 为什么做这个项目？

市面上的通用大模型榜单往往过于笼统，很难直接回答个人和团队的真实选型问题——「**在我的具体任务里，该用哪个模型、开哪一档思考强度？**」

原因很简单：实际效果从来不只取决于模型本身。**每个人与 AI 沟通的方式（提示词习惯）、代码库复杂度、本地安装的 Skills / MCP 以及所使用的 AI Agent（Harness）**，都会显著影响最终产出。脱离你真实工作环境的外部跑分，指导性天然有限。

真正靠谱的选型，终究要靠**自己真实任务中的长期积累**；但平时单跑一个模型只凭体感，又很容易被单次偶然发挥或近因效应误导。`llm-eval-hub` 想解决的就是这件事：

- **贴合真实环境**：直接在你自己的业务项目、提示词习惯和本地 Skills / MCP 环境中发起同题对照，不脱离实战；
- **按任务域长期沉淀**：把后端重构、前端 UI、Code Review、视频制作等不同任务分开统计，避免笼统求平均；
- **看清思考强度性价比**：通过同题配对数据观察 `low / medium / high / max` 的真实收益与回退拐点；
- **厘清模型与 Agent 增益**：既支持在同 Agent、同环境下控变量纯比模型，也支持对比不同订阅制 Agent/Harness 本身的差异。

**什么时候适合跑？** 除了新模型上线或团队集中选型外，日常在**订阅额度充足或周期额度快要过期**时，顺手挑一个手头的真实需求跑一轮多模型 / 多思考强度盲评，就能以极低成本持续沉淀出**只属于你和团队的实战选型雷达**。

---

## 核心特性

- **双组件解耦（不锁死 Orca）**：`Hub` 数据分析中心 + `eval-hub` CLI + `skills/eval-benchmark` 标准协议。推荐 Orca Orchestration 作为默认自动化编排方案，同时完整支持手动多 Worktree 与其他编排工具。
- **物理双层隐私分离**：
  - 脱敏指标层存入 SQLite（`/data/hub.db`，预留 `namespace` 字段方便未来部门权限隔离）；
  - 敏感原文层独立 Gzip 存储（`/data/artifacts/<expId>/`），支持 `--metrics-only` 零原文上报，也支持事后一键清理敏感原文而保留汇总榜单；
  - `diffSummary`（改动统计）默认保留，**`diffPatch`（完整源码 Diff）默认不上传**（可通过 `--include-diff` 开启），`thinkingTrace` 默认压缩上传（可通过 `--no-thinking` 关闭）。
- **强制对照 + 默认匿名盲评**：协议强制每次实验至少 2 组对照（`runs.length >= 2`）；`eval-hub prepare-judge` 默认将候选匿名化为 `Candidate-A/B/C...`，评完后由 `unblind` 自动解盲。
- **双字段能力域与三档治理**：内置 10 大能力域及版本化标准 Rubric 模板（不跨域混排）；编排者必选预设 `domain`，也可附带 `proposedDomain`。服务端默认 `review` 模式（安全入库 + 进建议箱供管理员审批晋升/合并），支持切换 `strict` / `auto`。
- **双轨科学汇总**：Bradley-Terry MLE (Elo) 相对实力 + Bootstrap 95% 置信区间、均分/中位数/地板分/翻车率、硬指标全过率、严格配对的思考强度演进曲线（含过度思考回退警示）、帕累托前沿散点图。
- **多 Agent 视角切换 & 执行/评分分离**：一键切换「同 Agent 控变量」「同模型看 Harness」「实战组合全景」；`runs` 与 `evaluations` 解耦，支持多份裁判评单与人工校准改分且永不覆盖原始记录。
- **中英双语 & 单容器自托管**：界面默认中文、一键切换英文；单 Docker 镜像、单端口 `3100`、只需挂载一个 `/data` 目录。

---

## Harness 采集能力矩阵（L1 / L2 / L3 分级降级）

不同 AI Agent 日志透明程度不同，选型测试前可清楚了解能采集到哪一层数据：

| Harness | 最高级别 | 完整 Thinking | Reasoning Tokens | 纯推理耗时 | 费用 | 内置适配器 |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `pi` | **L3** | 是 | 是 | 是 | 是 | 已内置 |
| `omp` | **L3** | 是 | 是 | 是（含 TTFT） | 是 | 已内置 |
| `codex` | **L2/L3** | 视日志摘要 | 视版本 | 部分 | 视日志 | 已内置 |
| `claude-code` | **L2/L3** | 是 | 部分 | 视日志 | 估算 | 已内置 |
| `opencode` | **L2/L3** | 视模型/表结构 | 视日志 | 部分 | 是 | 已内置（只读 `opencode.db`） |
| `antigravity` / `deepseek-harness` / `zcode` / `kimi-code` / `cursor` / `minimax-code` / `generic` | **L1/L2** | 通常无 | 通常无 | 需手填 | 可估算 | 通用 Git + 元信息模板 |

> 提示：若想深度对比模型的思考方式与思考强度演进，建议优先使用 `pi` / `omp` 等 L3 透明 Agent。
> 内置 L2/L3 适配器还提供通用的跨 Agent / Worktree 共享记忆污染启发式检测（覆盖注入消息、Hook 与工具调用，如 Memorix、Mem0、OpenMemory、MCP 记忆服务等），辅助人工判定纯净度（`clean` / `partial-leak` / `tainted`）。

---

## 仓库结构

```text
llm-eval-hub/
├── packages/schema/      # Zod v1 协议、10 大预设域/Rubric、统计引擎、历史 HTML 解析、离线报告导出
├── packages/cli/         # eval-hub CLI（适配器、盲评打包/解盲、校验、脱敏推送、HTML 导入）
├── apps/server/          # Node 24 + Hono + node:sqlite (WAL) API 服务与 Gzip 原文存储
├── apps/web/             # React 19 + Vite + Tailwind v4 + ECharts + i18next 双语看板
├── skills/eval-benchmark/# 标准评测 Skill（含隔离清单、Rubric、Orca 及手动/通用指引）
├── docs/design/          # 权威架构设计文档
├── Dockerfile            # 单容器多阶段构建
└── docker-compose.yml    # 局域网自托管编排
```

---

## 快速开始

要求：`Node.js >= 22.5`（推荐 Node 24 LTS）。

### 1. 个人本地模式（零 Docker，推荐）

一个 npm 包内置完整 CLI、本地服务端、Web 看板和 `eval-benchmark` Skill，数据默认存于 `~/.llm-eval-hub/data`（结构与 Docker `/data` 100% 一致）：

```bash
npm install -g llm-eval-hub   # 或 pnpm add -g llm-eval-hub

# 安装标准评测 Skill 到本机 Agent 目录
eval-hub install-skill

# 环境体检
eval-hub doctor

# 导入历史单页 HTML 报告（即使服务没启动也会直接入库到本地 SQLite + gzip 原文层）
eval-hub import-html /path/to/report.html --push

# 自动后台拉起本地 Hub 并打开浏览器
eval-hub open
```

常用本地服务与升级命令：

```bash
eval-hub start / stop / restart / status / logs
eval-hub update --check   # 检查更新
eval-hub update           # 自动升级并重启运行中的本地服务
```

### 2. 团队局域网 / 服务器部署（GHCR 预构建镜像，无需源码）

参见 [DEPLOY.md](DEPLOY.md)：使用 `docker-compose.yml` + `docker-compose.{lan,prod}.yml` + `scripts/deploy/*.sh`，一键拉取 GitHub CI 构建的多架构镜像并钉版本回滚。

```bash
cp .env.example .env
chmod +x scripts/deploy/*.sh
./scripts/deploy/start.sh
```

团队成员配置远程地址后，同一条 `eval-hub push` 会自动推送到远程 Hub：

```bash
eval-hub config set server http://<hub-host>:3100
eval-hub config set token <HUB_API_TOKEN>
```

### 3. 标准新实验 CLI 流程（默认匿名盲评 + 默认不传 diffPatch）

```bash
eval-hub adapters
eval-hub init-spec --out spec.json
eval-hub collect --spec spec.json --out ./eval-workspace
eval-hub prepare-judge --dir ./eval-workspace
# （由裁判按 judge-packet/ 中的 Rubric 盲评写出 judge-result.json）
eval-hub unblind --dir ./eval-workspace --judge-result ./eval-workspace/judge-result.json --out ./eval-workspace/eval-bundle.json
eval-hub validate ./eval-workspace/eval-bundle.json
eval-hub push ./eval-workspace/eval-bundle.json
```

> 隐私选项：`--metrics-only`（不传任何原文层）、`--no-thinking`（不传思考轨迹）、`--include-diff`（显式附带源码 Git Diff 补丁）。

### 4. 从源码本地开发

```bash
pnpm install
pnpm build
pnpm dev
```

---

## 协议与许可

本项目采用 [MIT License](LICENSE)。

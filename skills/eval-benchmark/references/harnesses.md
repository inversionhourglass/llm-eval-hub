# Harness Telemetry Capability Matrix

Different AI Agents / Harnesses expose different log granularity. Inform benchmark participants upfront what data tier will be collected:

- **L1 (Core Required)**: Metadata, domain, tags, hard checks, completion status, judge scores, pros/cons. Every agent supports L1.
- **L2 (Standard Telemetry)**: Wall-clock duration, token counts, cost (reported or estimated), turn/tool counts, git diff summary.
- **L3 (Deep Trajectory)**: Per-turn full thinking text, reasoning tokens, pure model inference duration, tool error timeline, automatic contamination hints.

| Harness | Max Tier | Full Thinking | Reasoning Tok | Model Latency | Cost | Adapter |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| `pi` | **L3** | Full | Yes | Yes | Yes | Built-in (`~/.pi/agent/sessions`) |
| `omp` | **L3** | Full | Yes | Yes (+TTFT) | Yes | Built-in (`~/.omp/agent/sessions`) |
| `codex` | **L2/L3** | When summarized | Version-dependent | Partial | Partial | Built-in (`~/.codex/sessions`) |
| `claude-code` | **L2/L3** | Full | Partial | Partial | Estimated | Built-in (`~/.claude/projects`) |
| `opencode` | **L2/L3** | Model-dependent | Partial | Partial | Yes | Built-in (read-only `opencode.db`) |
| `antigravity` | **L2** | No | No | Partial | No | Generic git + metadata |
| `deepseek-harness` | **L2** | No | No | Partial | No | Generic git + metadata |
| `zcode` | **L2** | No | No | Partial | No | Generic git + metadata |
| `kimi-code` | **L2** | No | No | Partial | No | Generic git + metadata |
| `cursor` | **L2** | No | No | Partial | No | Generic git + metadata |
| `minimax-code` | **L2** | No | No | Partial | No | Generic git + metadata |
| `generic` | **L1** | No | No | Manual | Manual | Built-in fallback |

Run `eval-hub adapters` for the live matrix bundled with your installed CLI.

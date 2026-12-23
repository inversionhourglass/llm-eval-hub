# Canonical Domains & Rubric Guides

Every experiment MUST specify one canonical `domain`. Weights sum to 100 (minor per-task weight overrides are allowed via `rubricWeights`).

| Domain ID | 中文 | Dimensions & Default Weights |
| --- | --- | --- |
| `backend` | 后端工程 | `requirements` (25), `architecture` (20), `performance` (15), `testing` (15), `standards` (15), `efficiency` (10) |
| `frontend` | 前端与 UI | `requirements_ux` (25), `visual_craft` (20), `component_arch` (15), `edge_a11y_responsive` (15), `verification_standards` (15), `efficiency` (10) |
| `fullstack` | 全栈需求 | `e2e_requirements` (25), `api_contract_arch` (20), `ui_ux_quality` (15), `testing_verification` (15), `standards_docs` (15), `efficiency` (10) |
| `code-review` | 代码审查 | `recall_real_bugs` (30), `precision_low_fp` (20), `root_cause_severity` (20), `actionable_fixes` (20), `clarity_efficiency` (10) |
| `debugging` | 排障修复 | `root_cause_accuracy` (30), `fix_minimal_complete` (25), `regression_tests` (20), `investigation_efficiency` (15), `standards_postmortem` (10) |
| `architecture` | 架构设计 | `problem_framing` (25), `tradeoff_depth` (25), `feasibility_risks` (20), `clarity_specificity` (20), `efficiency` (10) |
| `testing` | 测试工程 | `coverage_edge_cases` (30), `test_isolation_realism` (25), `failure_signal_quality` (20), `maintainability` (15), `efficiency` (10) |
| `devops` | 运维部署 | `correctness_reliability` (30), `security_idempotency` (25), `observability_rollback` (20), `docs_ergonomics` (15), `efficiency` (10) |
| `media-creative` | 视频与创意 | `narrative_creativity` (25), `visual_audio_craft` (25), `toolchain_control` (20), `fidelity_consistency` (20), `efficiency` (10) |
| `research-docs` | 调研与文档 | `accuracy_evidence` (30), `synthesis_insight` (25), `structure_clarity` (20), `completeness` (15), `efficiency` (10) |

## Objective Hard Checks (Separate from Subjective Score)
Record independently on each run's `hardChecks`:
- `buildPass`: `true | false | null`
- `testsPass`: `true | false | null`
- `lintPass`: `true | false | null`
- `typecheckPass`: `true | false | null`
- `rulesCompliant`: `true | false | null` (e.g., no `as any`, respects repo conventions)
- `customChecks`: task-specific pass/fail checks

## Proposing a New Domain
If a task does not fit well into any built-in domain, still select the closest `domain` AND add:
```json
"proposedDomain": "security-audit",
"proposedDomainReason": "Focused on vulnerability threat modeling and exploit PoC review"
```
Under the default `review` governance mode on the Hub server, the experiment is ingested safely under the fallback domain and queued in the Admin Governance Inbox.

export const INIT_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS domains (
  id TEXT PRIMARY KEY,
  label_zh TEXT NOT NULL,
  label_en TEXT NOT NULL,
  description_zh TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  is_builtin INTEGER NOT NULL DEFAULT 0,
  rubric_id TEXT NOT NULL,
  rubric_version INTEGER NOT NULL DEFAULT 1,
  dimensions_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS domain_proposals (
  id TEXT PRIMARY KEY,
  proposed_domain TEXT NOT NULL,
  fallback_domain TEXT NOT NULL,
  reason TEXT,
  experiment_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  resolved_target_domain TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS model_aliases (
  id TEXT PRIMARY KEY,
  pattern TEXT NOT NULL UNIQUE,
  canonical_model_id TEXT NOT NULL,
  family TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_pricing (
  canonical_model_id TEXT PRIMARY KEY,
  input_per_1m REAL NOT NULL,
  output_per_1m REAL NOT NULL,
  cache_read_per_1m REAL NOT NULL DEFAULT 0,
  reasoning_per_1m REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hub_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  namespace TEXT NOT NULL DEFAULT 'default',
  project_ref TEXT,
  domain TEXT NOT NULL,
  proposed_domain TEXT,
  proposed_domain_reason TEXT,
  experiment_mode TEXT NOT NULL,
  judging_mode TEXT NOT NULL,
  interaction_mode TEXT NOT NULL,
  task_summary TEXT NOT NULL,
  complexity TEXT NOT NULL,
  clarity TEXT NOT NULL,
  repo_type TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  base_commit TEXT,
  rubric_id TEXT,
  rubric_weights_json TEXT,
  orchestrator_agent TEXT NOT NULL,
  orchestrator_model TEXT NOT NULL,
  orchestrator_effort TEXT,
  has_sensitive_artifacts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  imported_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  run_key TEXT NOT NULL,
  label TEXT NOT NULL,
  harness TEXT NOT NULL,
  harness_version TEXT,
  provider TEXT,
  raw_model_id TEXT NOT NULL,
  canonical_model_id TEXT NOT NULL,
  effort_raw TEXT NOT NULL,
  effort_tier TEXT NOT NULL,
  telemetry_tier TEXT NOT NULL,
  status TEXT NOT NULL,
  purity TEXT NOT NULL,
  purity_note TEXT,
  human_interventions INTEGER NOT NULL DEFAULT 0,
  billing_mode TEXT NOT NULL DEFAULT 'unknown',
  commit_sha TEXT,
  wall_clock_sec REAL,
  model_duration_sec REAL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  reasoning_tokens INTEGER,
  total_tokens INTEGER,
  reported_cost_usd REAL,
  estimated_cost_usd REAL,
  turn_count INTEGER,
  tool_call_count INTEGER,
  tool_error_count INTEGER,
  think_chars INTEGER,
  think_block_count INTEGER,
  avg_think_chars REAL,
  peak_think_chars INTEGER,
  files_changed INTEGER,
  additions INTEGER,
  deletions INTEGER,
  hard_checks_json TEXT,
  artifact_flags_json TEXT NOT NULL,
  UNIQUE(experiment_id, run_key)
);

CREATE TABLE IF NOT EXISTS evaluations (
  id TEXT PRIMARY KEY,
  experiment_id TEXT NOT NULL REFERENCES experiments(id) ON DELETE CASCADE,
  is_primary INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL,
  judge_agent TEXT NOT NULL,
  judge_model TEXT NOT NULL,
  judge_effort TEXT,
  judging_mode TEXT NOT NULL,
  parent_evaluation_id TEXT,
  summary_markdown TEXT,
  decision_matrix_json TEXT,
  topic_heatmap_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS run_scores (
  id TEXT PRIMARY KEY,
  evaluation_id TEXT NOT NULL REFERENCES evaluations(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  total_score REAL NOT NULL,
  grade TEXT NOT NULL,
  rank INTEGER NOT NULL,
  dimension_scores_json TEXT NOT NULL,
  subtitle TEXT,
  pros_json TEXT NOT NULL,
  cons_json TEXT NOT NULL,
  calibration_note TEXT,
  UNIQUE(evaluation_id, run_id)
);

CREATE INDEX IF NOT EXISTS idx_experiments_domain_created ON experiments(domain, created_at);
CREATE INDEX IF NOT EXISTS idx_experiments_namespace ON experiments(namespace);
CREATE INDEX IF NOT EXISTS idx_runs_experiment ON runs(experiment_id);
CREATE INDEX IF NOT EXISTS idx_runs_entity ON runs(canonical_model_id, effort_tier, harness);
CREATE INDEX IF NOT EXISTS idx_evaluations_experiment ON evaluations(experiment_id, is_primary);
CREATE INDEX IF NOT EXISTS idx_run_scores_evaluation ON run_scores(evaluation_id);
CREATE INDEX IF NOT EXISTS idx_domain_proposals_status ON domain_proposals(status);
`;

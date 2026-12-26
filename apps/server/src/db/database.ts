import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_DOMAINS,
  DEFAULT_MODEL_ALIASES,
  DEFAULT_MODEL_PRICING,
  HubSettingsSchema,
  normalizeEffortTier,
  type DomainDefinition,
  type HubSettings,
  type ModelAlias,
  type ModelPricing,
} from '@llm-eval-hub/schema';
import { INIT_SQL } from './migrations/init-sql.js';

export interface HubDatabase {
  sqlite: DatabaseSync;
  dataDir: string;
  close(): void;
  transaction<T>(fn: () => T): T;
  getMutationVersion(): number;
  bumpMutationVersion(): number;
  getSettings(): HubSettings;
  updateSettings(patch: HubSettingsPatch): HubSettings;
  listDomains(): DomainDefinition[];
  getDomain(id: string): DomainDefinition | undefined;
  upsertDomain(domain: DomainDefinition): void;
  listAliases(): ModelAlias[];
  listPricing(): ModelPricing[];
}

export type HubSettingsPatch = Partial<Omit<HubSettings, 'driftDetection'>> & {
  driftDetection?: Partial<HubSettings['driftDetection']>;
};

export function openHubDatabase(dataDir: string): HubDatabase {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'hub.db');
  const sqlite = new DatabaseSync(dbPath);

  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec('PRAGMA busy_timeout = 5000;');

  sqlite.exec(INIT_SQL);

  const now = new Date().toISOString();
  const hasMigration1 = sqlite
    .prepare('SELECT version FROM schema_migrations WHERE version = 1')
    .get();
  if (!hasMigration1) {
    sqlite
      .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)')
      .run(now);
  }

  const hasMigration2 = sqlite
    .prepare('SELECT version FROM schema_migrations WHERE version = 2')
    .get();
  if (!hasMigration2) {
    sqlite.exec('BEGIN IMMEDIATE;');
    try {
      const existingRuns = sqlite
        .prepare('SELECT id, effort_raw, effort_tier FROM runs')
        .all() as Array<{ id: string; effort_raw: string; effort_tier: string }>;
      const updateTier = sqlite.prepare('UPDATE runs SET effort_tier = ? WHERE id = ?');
      for (const row of existingRuns) {
        const nextTier = normalizeEffortTier(String(row.effort_raw));
        const prevTier = String(row.effort_tier);
        const shouldBackfill =
          nextTier !== prevTier &&
          ((prevTier === 'low' && nextTier === 'minimal') ||
            (prevTier === 'max' && nextTier === 'xhigh') ||
            (prevTier === 'custom' && nextTier !== 'custom'));
        if (shouldBackfill) {
          updateTier.run(nextTier, String(row.id));
        }
      }
      sqlite
        .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)')
        .run(now);
      sqlite.exec('COMMIT;');
    } catch (err) {
      sqlite.exec('ROLLBACK;');
      throw err;
    }
  }

  // Seed default domains idempotently
  const insertDomain = sqlite.prepare(`
    INSERT OR IGNORE INTO domains (
      id, label_zh, label_en, description_zh, description_en,
      is_builtin, rubric_id, rubric_version, dimensions_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const d of DEFAULT_DOMAINS) {
    insertDomain.run(
      d.id,
      d.labelZh,
      d.labelEn,
      d.descriptionZh,
      d.descriptionEn,
      d.isBuiltin ? 1 : 0,
      d.rubricId,
      d.rubricVersion,
      JSON.stringify(d.dimensions),
      now,
    );
  }

  // Seed default model aliases idempotently
  const insertAlias = sqlite.prepare(`
    INSERT OR IGNORE INTO model_aliases (id, pattern, canonical_model_id, family, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const a of DEFAULT_MODEL_ALIASES) {
    insertAlias.run(a.id, a.pattern, a.canonicalModelId, a.family ?? null, now);
  }

  // Seed default pricing idempotently
  const insertPricing = sqlite.prepare(`
    INSERT OR IGNORE INTO model_pricing (
      canonical_model_id, input_per_1m, output_per_1m, cache_read_per_1m,
      reasoning_per_1m, currency, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const p of DEFAULT_MODEL_PRICING) {
    insertPricing.run(
      p.canonicalModelId,
      p.inputPer1M,
      p.outputPer1M,
      p.cacheReadPer1M,
      p.reasoningPer1M,
      p.currency,
      now,
    );
  }

  // Seed default settings idempotently
  const insertSetting = sqlite.prepare(`
    INSERT OR IGNORE INTO hub_settings (key, value_json, updated_at) VALUES (?, ?, ?)
  `);
  const defaults = HubSettingsSchema.parse({});
  insertSetting.run('domainGovernanceMode', JSON.stringify(defaults.domainGovernanceMode), now);
  insertSetting.run('acceptDiffPatch', JSON.stringify(defaults.acceptDiffPatch), now);
  insertSetting.run('acceptThinkingTrace', JSON.stringify(defaults.acceptThinkingTrace), now);
  insertSetting.run('defaultPurityFilter', JSON.stringify(defaults.defaultPurityFilter), now);
  insertSetting.run('driftDetection', JSON.stringify(defaults.driftDetection), now);

  let mutationVersion = 1;
  function getMutationVersion(): number {
    return mutationVersion;
  }
  function bumpMutationVersion(): number {
    mutationVersion += 1;
    return mutationVersion;
  }

  function transaction<T>(fn: () => T): T {
    sqlite.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      sqlite.exec('COMMIT;');
      bumpMutationVersion();
      return result;
    } catch (err) {
      sqlite.exec('ROLLBACK;');
      throw err;
    }
  }

  function getSettings(): HubSettings {
    const rows = sqlite.prepare('SELECT key, value_json FROM hub_settings').all() as Array<{
      key: string;
      value_json: string;
    }>;
    const raw: Record<string, unknown> = {};
    for (const row of rows) {
      raw[row.key] = JSON.parse(row.value_json);
    }
    return HubSettingsSchema.parse(raw);
  }

  function updateSettings(patch: HubSettingsPatch): HubSettings {
    const current = getSettings();
    const next = HubSettingsSchema.parse({
      ...current,
      ...patch,
      driftDetection: {
        ...current.driftDetection,
        ...(patch.driftDetection ?? {}),
      },
    });
    const stmt = sqlite.prepare(`
      INSERT INTO hub_settings (key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `);
    const ts = new Date().toISOString();
    transaction(() => {
      stmt.run('domainGovernanceMode', JSON.stringify(next.domainGovernanceMode), ts);
      stmt.run('acceptDiffPatch', JSON.stringify(next.acceptDiffPatch), ts);
      stmt.run('acceptThinkingTrace', JSON.stringify(next.acceptThinkingTrace), ts);
      stmt.run('defaultPurityFilter', JSON.stringify(next.defaultPurityFilter), ts);
      stmt.run('driftDetection', JSON.stringify(next.driftDetection), ts);
    });
    return next;
  }

  function mapDomainRow(row: Record<string, unknown>): DomainDefinition {
    return {
      id: String(row.id),
      labelZh: String(row.label_zh),
      labelEn: String(row.label_en),
      descriptionZh: String(row.description_zh ?? ''),
      descriptionEn: String(row.description_en ?? ''),
      isBuiltin: Boolean(row.is_builtin),
      rubricId: String(row.rubric_id),
      rubricVersion: Number(row.rubric_version ?? 1),
      dimensions: JSON.parse(String(row.dimensions_json)),
    };
  }

  function listDomains(): DomainDefinition[] {
    const rows = sqlite
      .prepare('SELECT * FROM domains ORDER BY is_builtin DESC, id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapDomainRow);
  }

  function getDomain(id: string): DomainDefinition | undefined {
    const row = sqlite.prepare('SELECT * FROM domains WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? mapDomainRow(row) : undefined;
  }

  function upsertDomain(domain: DomainDefinition): void {
    sqlite
      .prepare(`
        INSERT INTO domains (
          id, label_zh, label_en, description_zh, description_en,
          is_builtin, rubric_id, rubric_version, dimensions_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          label_zh = excluded.label_zh,
          label_en = excluded.label_en,
          description_zh = excluded.description_zh,
          description_en = excluded.description_en,
          rubric_id = excluded.rubric_id,
          rubric_version = excluded.rubric_version,
          dimensions_json = excluded.dimensions_json
      `)
      .run(
        domain.id,
        domain.labelZh,
        domain.labelEn,
        domain.descriptionZh,
        domain.descriptionEn,
        domain.isBuiltin ? 1 : 0,
        domain.rubricId,
        domain.rubricVersion,
        JSON.stringify(domain.dimensions),
        new Date().toISOString(),
      );
    bumpMutationVersion();
  }

  function listAliases(): ModelAlias[] {
    const rows = sqlite
      .prepare('SELECT id, pattern, canonical_model_id, family, created_at FROM model_aliases ORDER BY pattern ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      pattern: String(r.pattern),
      canonicalModelId: String(r.canonical_model_id),
      family: r.family === null ? null : String(r.family),
      createdAt: String(r.created_at),
    }));
  }

  function listPricing(): ModelPricing[] {
    const rows = sqlite
      .prepare('SELECT * FROM model_pricing ORDER BY canonical_model_id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      canonicalModelId: String(r.canonical_model_id),
      inputPer1M: Number(r.input_per_1m),
      outputPer1M: Number(r.output_per_1m),
      cacheReadPer1M: Number(r.cache_read_per_1m),
      reasoningPer1M: Number(r.reasoning_per_1m),
      currency: String(r.currency),
      updatedAt: String(r.updated_at),
    }));
  }

  return {
    sqlite,
    dataDir,
    close: () => sqlite.close(),
    transaction,
    getMutationVersion,
    bumpMutationVersion,
    getSettings,
    updateSettings,
    listDomains,
    getDomain,
    upsertDomain,
    listAliases,
    listPricing,
  };
}

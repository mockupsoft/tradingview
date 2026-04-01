import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { parseBarsJson } from "./barsSnapshot";
import type { Candle } from "./types";

let _db: Database.Database | null = null;

export function getDbPath(): string {
  const env = process.env.SQLITE_PATH;
  if (env) return env;
  const dir = path.join(process.cwd(), "data");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return path.join(dir, "portal.db");
}

export function getDb(): Database.Database {
  if (_db) return _db;
  const dbPath = getDbPath();
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  initSchema(db);
  _db = db;
  return db;
}

function initSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS strategy_versions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      config_json TEXT NOT NULL,
      config_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS data_snapshots (
      id TEXT PRIMARY KEY,
      symbol TEXT NOT NULL,
      interval TEXT NOT NULL,
      range_start_ms INTEGER NOT NULL,
      range_end_ms INTEGER NOT NULL,
      source TEXT NOT NULL,
      bars_hash TEXT NOT NULL,
      row_count INTEGER NOT NULL,
      quality_json TEXT NOT NULL,
      bars_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      strategy_version_id TEXT NOT NULL,
      data_snapshot_id TEXT NOT NULL,
      engine_version TEXT NOT NULL,
      status TEXT NOT NULL,
      metrics_json TEXT,
      trades_json TEXT,
      rejected_signals_json TEXT,
      manifest_json TEXT NOT NULL,
      error_message TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (strategy_version_id) REFERENCES strategy_versions(id),
      FOREIGN KEY (data_snapshot_id) REFERENCES data_snapshots(id)
    );

    CREATE INDEX IF NOT EXISTS idx_runs_created ON runs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_runs_snapshot ON runs(data_snapshot_id);

    CREATE TABLE IF NOT EXISTS run_analysis (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL UNIQUE,
      analysis_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );

    CREATE TABLE IF NOT EXISTS rejection_analysis (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL UNIQUE,
      analysis_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );

    CREATE TABLE IF NOT EXISTS parity_results (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      portal_metrics_json TEXT NOT NULL,
      tv_metrics_json TEXT NOT NULL,
      result_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );
    CREATE INDEX IF NOT EXISTS idx_parity_run ON parity_results(run_id);

    CREATE TABLE IF NOT EXISTS reliability_recompute_telemetry (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      trade_count INTEGER NOT NULL,
      is_reliable_old INTEGER,
      is_reliable_new INTEGER NOT NULL,
      score_old INTEGER,
      score_new INTEGER NOT NULL,
      flags_old_json TEXT,
      flags_new_json TEXT NOT NULL,
      blocked_old_json TEXT,
      blocked_new_json TEXT NOT NULL,
      delta_flags_added_json TEXT NOT NULL,
      delta_flags_removed_json TEXT NOT NULL,
      delta_blocked_added_json TEXT NOT NULL,
      delta_blocked_removed_json TEXT NOT NULL,
      threshold_snapshot_json TEXT NOT NULL,
      reliability_version INTEGER NOT NULL,
      scoring_version INTEGER NOT NULL,
      recompute_batch_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id)
    );
    CREATE INDEX IF NOT EXISTS idx_rel_telemetry_batch ON reliability_recompute_telemetry(recompute_batch_id);
    CREATE INDEX IF NOT EXISTS idx_rel_telemetry_run ON reliability_recompute_telemetry(run_id);
    CREATE INDEX IF NOT EXISTS idx_rel_telemetry_created ON reliability_recompute_telemetry(created_at);

    CREATE TABLE IF NOT EXISTS parameter_sweeps (
      id TEXT PRIMARY KEY,
      base_config_hash TEXT NOT NULL,
      data_snapshot_id TEXT NOT NULL,
      grid_json TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      best_run_id TEXT,
      worst_run_id TEXT,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (data_snapshot_id) REFERENCES data_snapshots(id)
    );
  `);
}

export function insertStrategyVersion(row: {
  id: string;
  name: string;
  configJson: string;
  configHash: string;
  createdAt: number;
}) {
  const db = getDb();
  db.prepare(
    `INSERT INTO strategy_versions (id, name, config_json, config_hash, created_at)
     VALUES (@id, @name, @configJson, @configHash, @createdAt)`,
  ).run(row);
}

export function findStrategyVersionByHash(
  configHash: string,
): { id: string } | null {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT id FROM strategy_versions WHERE config_hash = ? LIMIT 1`,
    )
    .get(configHash) as { id: string } | undefined;
  return r ?? null;
}

export function insertDataSnapshot(row: {
  id: string;
  symbol: string;
  interval: string;
  rangeStartMs: number;
  rangeEndMs: number;
  source: string;
  barsHash: string;
  rowCount: number;
  qualityJson: string;
  barsJson: string;
}) {
  const db = getDb();
  db.prepare(
    `INSERT INTO data_snapshots (
      id, symbol, interval, range_start_ms, range_end_ms, source,
      bars_hash, row_count, quality_json, bars_json
    ) VALUES (
      @id, @symbol, @interval, @rangeStartMs, @rangeEndMs, @source,
      @barsHash, @rowCount, @qualityJson, @barsJson
    )`,
  ).run(row);
}

export function findDataSnapshotByHash(
  barsHash: string,
): { id: string } | null {
  const db = getDb();
  const r = db
    .prepare(`SELECT id FROM data_snapshots WHERE bars_hash = ? LIMIT 1`)
    .get(barsHash) as { id: string } | undefined;
  return r ?? null;
}

export function getDataSnapshotById(id: string): {
  candles1h: Candle[];
  candles4h?: Candle[];
  /** @deprecated kullan candles1h */
  bars: Candle[];
  symbol: string;
  interval: string;
} | null {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT bars_json, symbol, interval FROM data_snapshots WHERE id = ?`,
    )
    .get(id) as
    | { bars_json: string; symbol: string; interval: string }
    | undefined;
  if (!r) return null;
  const parsed = parseBarsJson(r.bars_json);
  return {
    candles1h: parsed.candles1h,
    candles4h: parsed.candles4h,
    bars: parsed.candles1h,
    symbol: r.symbol,
    interval: r.interval,
  };
}

export function insertRun(row: {
  id: string;
  strategyVersionId: string;
  dataSnapshotId: string;
  engineVersion: string;
  status: string;
  metricsJson: string | null;
  tradesJson: string | null;
  rejectedSignalsJson: string | null;
  manifestJson: string;
  errorMessage: string | null;
  createdAt: number;
}) {
  const db = getDb();
  db.prepare(
    `INSERT INTO runs (
      id, strategy_version_id, data_snapshot_id, engine_version, status,
      metrics_json, trades_json, rejected_signals_json, manifest_json, error_message, created_at
    ) VALUES (
      @id, @strategyVersionId, @dataSnapshotId, @engineVersion, @status,
      @metricsJson, @tradesJson, @rejectedSignalsJson, @manifestJson, @errorMessage, @createdAt
    )`,
  ).run(row);
}

export function listRuns(limit = 50) {
  const db = getDb();
  return db
    .prepare(
      `SELECT r.id, r.created_at, r.status, r.engine_version,
              r.metrics_json, r.manifest_json,
              s.symbol, sv.name as strategy_name
       FROM runs r
       JOIN data_snapshots s ON s.id = r.data_snapshot_id
       JOIN strategy_versions sv ON sv.id = r.strategy_version_id
       ORDER BY r.created_at DESC
       LIMIT ?`,
    )
    .all(limit) as Array<{
    id: string;
    created_at: number;
    status: string;
    engine_version: string;
    metrics_json: string | null;
    manifest_json: string;
    symbol: string;
    strategy_name: string;
  }>;
}

export function getRunById(id: string) {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT r.*, s.symbol, sv.name as strategy_name, sv.config_json
       FROM runs r
       JOIN data_snapshots s ON s.id = r.data_snapshot_id
       JOIN strategy_versions sv ON sv.id = r.strategy_version_id
       WHERE r.id = ?`,
    )
    .get(id) as
    | {
        id: string;
        strategy_version_id: string;
        data_snapshot_id: string;
        engine_version: string;
        status: string;
        metrics_json: string | null;
        trades_json: string | null;
        rejected_signals_json: string | null;
        manifest_json: string;
        error_message: string | null;
        created_at: number;
        symbol: string;
        strategy_name: string;
        config_json: string;
      }
    | undefined;
  return r ?? null;
}

export function upsertRunAnalysis(row: {
  id: string;
  runId: string;
  analysisJson: string;
  createdAt: number;
}) {
  const db = getDb();
  db.prepare(
    `INSERT INTO run_analysis (id, run_id, analysis_json, created_at)
     VALUES (@id, @runId, @analysisJson, @createdAt)
     ON CONFLICT(run_id) DO UPDATE SET
       analysis_json = excluded.analysis_json,
       created_at = excluded.created_at`,
  ).run(row);
}

export function getRunAnalysisByRunId(
  runId: string,
): { analysis_json: string; created_at: number } | null {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT analysis_json, created_at FROM run_analysis WHERE run_id = ?`,
    )
    .get(runId) as { analysis_json: string; created_at: number } | undefined;
  return r ?? null;
}

export function upsertRejectionAnalysis(row: {
  id: string;
  runId: string;
  analysisJson: string;
  createdAt: number;
}) {
  const db = getDb();
  db.prepare(
    `INSERT INTO rejection_analysis (id, run_id, analysis_json, created_at)
     VALUES (@id, @runId, @analysisJson, @createdAt)
     ON CONFLICT(run_id) DO UPDATE SET
       analysis_json = excluded.analysis_json,
       created_at = excluded.created_at`,
  ).run(row);
}

export function getRejectionAnalysisByRunId(
  runId: string,
): { analysis_json: string; created_at: number } | null {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT analysis_json, created_at FROM rejection_analysis WHERE run_id = ?`,
    )
    .get(runId) as { analysis_json: string; created_at: number } | undefined;
  return r ?? null;
}

export function insertParityResult(row: {
  id: string;
  runId: string;
  portalMetricsJson: string;
  tvMetricsJson: string;
  resultJson: string;
  createdAt: number;
}) {
  const db = getDb();
  db.prepare(
    `INSERT INTO parity_results (
      id, run_id, portal_metrics_json, tv_metrics_json, result_json, created_at
    ) VALUES (
      @id, @runId, @portalMetricsJson, @tvMetricsJson, @resultJson, @createdAt
    )`,
  ).run(row);
}

export function getLatestParityForRun(runId: string): {
  id: string;
  portal_metrics_json: string;
  tv_metrics_json: string;
  result_json: string;
  created_at: number;
} | null {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT id, portal_metrics_json, tv_metrics_json, result_json, created_at
       FROM parity_results WHERE run_id = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(runId) as
    | {
        id: string;
        portal_metrics_json: string;
        tv_metrics_json: string;
        result_json: string;
        created_at: number;
      }
    | undefined;
  return r ?? null;
}

export function insertParameterSweep(row: {
  id: string;
  baseConfigHash: string;
  dataSnapshotId: string;
  gridJson: string;
  summaryJson: string;
  bestRunId: string | null;
  worstRunId: string | null;
  createdAt: number;
}) {
  const db = getDb();
  db.prepare(
    `INSERT INTO parameter_sweeps (
      id, base_config_hash, data_snapshot_id, grid_json, summary_json,
      best_run_id, worst_run_id, created_at
    ) VALUES (
      @id, @baseConfigHash, @dataSnapshotId, @gridJson, @summaryJson,
      @bestRunId, @worstRunId, @createdAt
    )`,
  ).run(row);
}

export function listOkRunIds(): string[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id FROM runs WHERE status = 'ok' AND metrics_json IS NOT NULL`,
    )
    .all() as { id: string }[];
  return rows.map((r) => r.id);
}

export function getParameterSweepById(id: string): {
  id: string;
  base_config_hash: string;
  data_snapshot_id: string;
  grid_json: string;
  summary_json: string;
  best_run_id: string | null;
  worst_run_id: string | null;
  created_at: number;
} | null {
  const db = getDb();
  const r = db
    .prepare(`SELECT * FROM parameter_sweeps WHERE id = ?`)
    .get(id) as
    | {
        id: string;
        base_config_hash: string;
        data_snapshot_id: string;
        grid_json: string;
        summary_json: string;
        best_run_id: string | null;
        worst_run_id: string | null;
        created_at: number;
      }
    | undefined;
  return r ?? null;
}

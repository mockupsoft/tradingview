import { assessDataQuality } from "./data-quality";
import {
  getDataSnapshotById,
  getLatestParityForRun,
  getRunById,
  upsertRejectionAnalysis,
  upsertRunAnalysis,
} from "./db";
import { runApexV16Backtest } from "./engine/apexV16/run";
import { runSimpleEmaBacktest } from "./engine/simpleEma";
import type { ReliabilityOutput } from "./reliabilityTypes";
import type { RegimeLabel } from "./services/analysis/types";
import type { RejectionAnalysisResult } from "./services/analysis/types";
import type { RunAnalysisResult } from "./services/analysis/types";
import { analyzeRejections } from "./services/analysis/rejectionAnalyzer";
import { analyzeRun } from "./services/analysis/runAnalyzer";
import {
  applyReliabilityToRejectionAnalysis,
  applyReliabilityToRunAnalysis,
  computeReliability,
} from "./services/validation/reliabilityEngine";
import type { ParityCheckResult } from "./services/validation/parityChecker";
import type {
  ApexV16Config,
  DataQualityReport,
  RejectedSignal,
  SimpleEmaConfig,
} from "./types";

export type RunIntelligenceCoreResult = {
  reliability: ReliabilityOutput;
  symbol: string;
  tradeCount: number;
  rawAnalysis: RunAnalysisResult;
  rejAnalysisRaw: RejectionAnalysisResult;
};

/**
 * Motor + veri ile güvenilirliği yeniden hesaplar (persist etmez).
 * Telemetry / kalibrasyon scriptleri için.
 */
export function computeRunIntelligenceCore(
  runId: string,
): RunIntelligenceCoreResult | null {
  const row = getRunById(runId);
  if (!row || row.status !== "ok" || !row.metrics_json) return null;
  const snap = getDataSnapshotById(row.data_snapshot_id);
  if (!snap?.candles1h?.length) return null;

  const cfg = JSON.parse(row.config_json) as { type?: string };
  let backtest;
  if (cfg.type === "simple_ema_v1") {
    backtest = runSimpleEmaBacktest(snap.candles1h, cfg as SimpleEmaConfig);
  } else {
    if (!snap.candles4h?.length) return null;
    backtest = runApexV16Backtest(
      snap.candles1h,
      snap.candles4h,
      cfg as ApexV16Config,
    );
  }

  const rawAnalysis = analyzeRun({
    metrics: backtest.metrics,
    trades: backtest.trades,
    equityCurve: backtest.equityCurve,
    candles1h: snap.candles1h,
  });

  const rejected: RejectedSignal[] = row.rejected_signals_json
    ? JSON.parse(row.rejected_signals_json)
    : [];
  const rejAnalysisRaw = analyzeRejections({
    rejectedSignals: rejected,
    candles1h: snap.candles1h,
  });

  const dq1h = assessDataQuality(snap.candles1h);
  const dq4h =
    snap.candles4h && snap.candles4h.length > 0
      ? assessDataQuality(snap.candles4h, { minBars: 40 })
      : null;
  const dataQualityFused: DataQualityReport = {
    ok: dq1h.ok && (!dq4h || dq4h.ok),
    warnings: [...dq1h.warnings, ...(dq4h?.warnings ?? [])],
    errors: [...dq1h.errors, ...(dq4h?.errors ?? [])],
    rowCount: dq1h.rowCount,
    rangeStartMs: dq1h.rangeStartMs,
    rangeEndMs: dq1h.rangeEndMs,
    duplicateTimestamps:
      dq1h.duplicateTimestamps + (dq4h?.duplicateTimestamps ?? 0),
    expectedStepMs: dq1h.expectedStepMs,
    gapCount: dq1h.gapCount + (dq4h?.gapCount ?? 0),
  };

  const regimeCellCounts: Partial<Record<RegimeLabel, number>> = {};
  if (rawAnalysis.regimeBreakdown) {
    for (const k of Object.keys(rawAnalysis.regimeBreakdown) as RegimeLabel[]) {
      regimeCellCounts[k] = rawAnalysis.regimeBreakdown[k].trades;
    }
  }

  const parityRow = getLatestParityForRun(runId);
  const parity: ParityCheckResult | null = parityRow
    ? (JSON.parse(parityRow.result_json) as ParityCheckResult)
    : null;

  const requireParity =
    process.env.REQUIRE_PARITY_FOR_RELIABILITY === "1" ||
    process.env.REQUIRE_PARITY_FOR_RELIABILITY === "true";

  const reliability = computeReliability({
    metrics: backtest.metrics,
    trades: backtest.trades,
    tradeCount: backtest.trades.length,
    rejectionAnalysis: rejAnalysisRaw,
    regimeCellCounts,
    sweep: null,
    parity,
    dataQuality: dataQualityFused,
    requireParityPass: requireParity,
  });

  return {
    reliability,
    symbol: row.symbol,
    tradeCount: backtest.trades.length,
    rawAnalysis,
    rejAnalysisRaw,
  };
}

export function computeFreshReliabilityForRun(runId: string): {
  reliability: ReliabilityOutput;
  symbol: string;
  tradeCount: number;
} | null {
  const core = computeRunIntelligenceCore(runId);
  if (!core) return null;
  return {
    reliability: core.reliability,
    symbol: core.symbol,
    tradeCount: core.tradeCount,
  };
}

/**
 * Replays the engine on the snapshot (deterministic) and persists run + rejection analysis.
 */
export function computeAndPersistRunIntelligence(runId: string): void {
  const core = computeRunIntelligenceCore(runId);
  if (!core) return;

  const analysis = applyReliabilityToRunAnalysis(
    core.rawAnalysis,
    core.reliability,
  );
  const rejAnalysis = applyReliabilityToRejectionAnalysis(
    core.rejAnalysisRaw,
    core.reliability,
  );

  const now = Date.now();
  upsertRunAnalysis({
    id: runId,
    runId,
    analysisJson: JSON.stringify(analysis),
    createdAt: now,
  });
  upsertRejectionAnalysis({
    id: `${runId}:rej`,
    runId,
    analysisJson: JSON.stringify(rejAnalysis),
    createdAt: now,
  });
}

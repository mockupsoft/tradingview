import type { CoverageGateEffectivenessResult } from "./analyzeCoverageGateEffectiveness";

function pct(x: number): string {
  return (x * 100).toFixed(1) + "%";
}

function ciRange(ci: { low: number; high: number }): string {
  return `${pct(ci.low)}–${pct(ci.high)}`;
}

function ppDelta(delta: number): string {
  const v = Math.abs(delta) * 100;
  const sign = delta >= 0 ? "+" : "-";
  return `${sign}${v.toFixed(1)}pp`;
}

/**
 * Coverage gate effectiveness raporu — özet, tablolar, bulgu, öneri.
 */
export function formatCoverageGateEffectivenessReport(
  result: CoverageGateEffectivenessResult,
): string {
  const lines: string[] = [];

  lines.push("=== COVERAGE GATE EFFECTIVENESS ===");
  lines.push(`Generated: ${result.generatedAt}`);
  lines.push(`Total comparisons: ${result.totalComparisons}`);
  lines.push("");

  lines.push("--- Decision-relevant snapshot ---");
  lines.push(`By impact: ${result.decisionRelevantSummary.byImpactSummary}`);
  lines.push(result.decisionRelevantSummary.confidenceOrderingSummary);
  if (result.decisionRelevantSummary.strongestContradiction) {
    lines.push(
      `Strongest contradiction to gate hypothesis: ${result.decisionRelevantSummary.strongestContradiction}`,
    );
  } else {
    lines.push(
      "Strongest contradiction to gate hypothesis: (none flagged — or insufficient detail)",
    );
  }
  lines.push("");

  lines.push("--- Uncertainty snapshot ---");
  lines.push(
    `Most reliable-looking comparison: ${result.uncertaintySnapshot.mostReliableComparison}`,
  );
  lines.push(
    `Strongest but too uncertain to trust: ${result.uncertaintySnapshot.mostUncertainComparison}`,
  );
  lines.push("");

  lines.push("--- Metric disclaimers ---");
  lines.push(`Proxy PnL: ${result.disclaimers.proxyPnl}`);
  lines.push(`Heuristic verdict: ${result.disclaimers.heuristicVerdict}`);
  lines.push("");

  lines.push("--- Executive summary ---");
  for (const s of result.executiveSummaryLines) {
    lines.push(`• ${s}`);
  }
  lines.push("");

  if (result.sampleSizeWarnings.length > 0) {
    lines.push("--- Sample size warnings ---");
    for (const w of result.sampleSizeWarnings) {
      lines.push(`⚠ ${w}`);
    }
    lines.push("");
  }

  lines.push("--- Coverage vs performance ---");
  lines.push(
    "Status   | Count | Deploy% | WinRate | WinRate 95% CI   | Proxy Avg PnL | FP Rate | FN Rate | DeployWin% | DeployWin 95% CI",
  );
  lines.push(
    "---------|-------|---------|---------|----------------|---------------|---------|---------|------------|-------------------",
  );
  for (const r of result.byStatus) {
    const avg =
      r.avgPnl != null && !Number.isNaN(r.avgPnl)
        ? r.avgPnl.toFixed(3)
        : "n/a";
    const dwr =
      r.deployWinRate != null ? pct(r.deployWinRate) : "n/a";
    const wrCi =
      r.totalDecisions > 0 ? ciRange(r.winRateCi95) : "n/a";
    const dwrCi =
      r.deployWinRateCi95 != null ? ciRange(r.deployWinRateCi95) : "n/a";
    lines.push(
      `${r.status.padEnd(8)} | ${String(r.totalDecisions).padStart(5)} | ${pct(r.deployPct).padStart(7)} | ${pct(r.winRate).padStart(7)} | ${wrCi.padStart(14)} | ${avg.padStart(13)} | ${pct(r.falsePositiveRate).padStart(7)} | ${pct(r.falseNegativeRate).padStart(7)} | ${dwr.padStart(10)} | ${dwrCi.padStart(17)}`,
    );
  }
  lines.push(
    "Note: Proxy Avg PnL = hindsight-aligned only (see disclaimers); not live expectancy.",
  );
  lines.push(
    "WinRate / DeployWin Wilson 95% CIs are for binomial proportions (match rate on decisions / on deploys).",
  );
  lines.push("");

  lines.push("--- Key proportion comparisons (uncertainty-aware) ---");
  lines.push(
    "Δ = first group minus second; 95% CIs via Wilson score; significance hints use overlap + min(n) heuristics only.",
  );
  for (const c of result.proportionComparisons) {
    lines.push(
      `• ${c.label}: ${ppDelta(c.delta)} absolute | hint: ${c.significanceHint} | n=${c.nA}/${c.nB} | CI A [${ciRange(c.ciA)}] vs CI B [${ciRange(c.ciB)}]`,
    );
  }
  if (result.proportionComparisons.length === 0) {
    lines.push("• (no pairwise comparisons — missing segment counts)");
  }
  lines.push("");

  if (result.uncertaintyNotes.length > 0) {
    lines.push("--- Uncertainty notes ---");
    for (const n of result.uncertaintyNotes) {
      lines.push(`• ${n}`);
    }
    lines.push("");
  }

  lines.push("--- Monotonicity (STRONG > OK > WARNING > BLOCK) ---");
  const m = result.keyChecks.monotonicity;
  lines.push(`Win rate ordered: ${m.winRateOrdered ? "yes" : "no"}`);
  lines.push(`Proxy Avg PnL ordered: ${m.avgPnlOrdered ? "yes" : "no"}`);
  lines.push(
    `STRONG win rate > WARNING: ${
      m.strongVsWarningWinRate === null
        ? "n/a (insufficient data)"
        : m.strongVsWarningWinRate
          ? "yes"
          : "no"
    }`,
  );
  lines.push("");

  lines.push("--- Key checks ---");
  lines.push(
    `STRONG bad-outcome rate (mismatch): ${
      result.keyChecks.strongBadOutcomeRate != null
        ? pct(result.keyChecks.strongBadOutcomeRate)
        : "n/a"
    }`,
  );
  lines.push(
    `BLOCK rows where base would deploy: ${result.keyChecks.blockRowsWhereBaseWouldDeploy}`,
  );
  lines.push(
    `FP rate among those (base deploy vs hindsight): ${
      result.keyChecks.blockBaseDeployFalsePositiveRate != null
        ? pct(result.keyChecks.blockBaseDeployFalsePositiveRate)
        : "n/a"
    }`,
  );
  lines.push("");

  lines.push("--- By coverageImpact ---");
  lines.push(
    "Impact               | Count | Gated match | Base match | Avg Δ match",
  );
  lines.push(
    "---------------------|-------|-------------|------------|------------",
  );
  for (const r of result.byImpact) {
    lines.push(
      `${r.impact.padEnd(20)} | ${String(r.totalDecisions).padStart(5)} | ${pct(r.gatedMatchRate).padStart(11)} | ${pct(r.baseMatchRate).padStart(10)} | ${r.avgMatchDelta.toFixed(4).padStart(10)}`,
    );
  }
  lines.push("");

  lines.push("--- By gated confidence ---");
  lines.push("Confidence | Count | Match rate");
  for (const c of result.byConfidence) {
    lines.push(
      `${c.confidence.padEnd(10)} | ${String(c.n).padStart(5)} | ${pct(c.matchRate)}`,
    );
  }
  lines.push("");

  lines.push(
    `--- Heuristic Verdict: ${result.verdict} (score ${result.verdictScore}) ---`,
  );
  lines.push(
    "This label is a replay-model heuristic, not causal proof of gate value in production.",
  );
  lines.push("");

  lines.push("--- Findings ---");
  for (const f of result.findings) {
    lines.push(`• ${f}`);
  }
  lines.push("");

  lines.push("--- Recommendations ---");
  for (const r of result.recommendations) {
    lines.push(`• ${r}`);
  }

  return lines.join("\n");
}

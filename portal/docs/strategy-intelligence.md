# Strategy intelligence layer

Deterministic analytics on top of existing runs. No LLM.

## UI (run detail)

- **Summary cards:** consistency score, long/short net PnL and trade counts, drawdown cluster summary.
- **Regime table:** `trending_high_vol` | `trending_low_vol` | `ranging_high_vol` | `ranging_low_vol` (derived from ADX + ATR% vs median).
- **Rejection table:** filter code, blocked count, profitable/harmful blocked (forward horizon), score.
- **Parity badge:** last `POST /api/runs/:id/parity` result (`PASS` / `FAIL`).

## JSON for future AI

All persisted blobs include `schemaVersion: 1`:

- `run_analysis.analysis_json`
- `rejection_analysis.analysis_json`
- `parameter_sweeps.summary_json`
- `parity_results.result_json`

## Engine rejection codes

See `lib/rejectionCodes.ts` and `RejectedSignal.code` (APEX: HTF / MTF / QTY / cooldown / cash; simple EMA: cash / already-in-position).

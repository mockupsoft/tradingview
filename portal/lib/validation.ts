import { z } from "zod";

export const simpleEmaConfigSchema = z.object({
  type: z.literal("simple_ema_v1"),
  fast: z.number().int().min(2).max(200),
  slow: z.number().int().min(3).max(400),
  atrPeriod: z.number().int().min(2).max(100),
  slAtrMult: z.number().min(0.1).max(10),
  positionPct: z.number().min(1).max(100),
  commissionPct: z.number().min(0).max(1),
  slippagePct: z.number().min(0).max(5),
  initialEquity: z.number().min(100).max(1e12),
  allowShort: z.boolean(),
});

export const postRunBodySchema = z.object({
  symbol: z.string().min(3).max(32),
  strategyName: z.string().min(1).max(120).optional(),
  /** Motor: varsayılan apex_v16 (Pine APEX portu). */
  engine: z.enum(["simple_ema_v1", "apex_v16"]).optional(),
  /** simple_ema_v1 veya apex_v16 alanları — runtime'da birleştirilir. */
  config: z.any().optional(),
  /** If true, fail run when data quality has errors (default true). */
  strictDataQuality: z.boolean().optional(),
  /** Gap/coverage/UTC checks block execution (stricter than default). */
  strictDataQualityFull: z.boolean().optional(),
});

const gridValues = z.union([
  z.number(),
  z.string(),
  z.boolean(),
]);

export const postSweepBodySchema = z.object({
  symbol: z.string().min(3).max(32),
  engine: z.enum(["simple_ema_v1", "apex_v16"]),
  baseConfig: z.record(z.string(), z.unknown()).optional(),
  grid: z.record(z.string(), z.array(gridValues)),
  strictDataQuality: z.boolean().optional(),
  strictDataQualityFull: z.boolean().optional(),
  maxCombinations: z.number().int().min(1).max(100).optional(),
});

export const postRunParityBodySchema = z.object({
  tvMetrics: z
    .object({
      netReturnPct: z.number().optional(),
      totalTrades: z.number().optional(),
      profitFactor: z.number().optional(),
      maxDrawdownPct: z.number().optional(),
    })
    .passthrough(),
});

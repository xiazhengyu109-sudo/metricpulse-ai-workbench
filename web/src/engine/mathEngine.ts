import type {
  AdditiveResult,
  AnomalyPoint,
  AnomalyStatus,
  AnomalyTriggerReason,
  KitagawaResult,
  LmdiResult,
} from './types';

export function roundTo(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round((val + Number.EPSILON) * factor) / factor;
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function stdPop(arr: number[]): number {
  if (arr.length === 0) return 0;
  const mean = arr.reduce((s, x) => s + x, 0) / arr.length;
  const variance = arr.reduce((s, x) => s + (x - mean) * (x - mean), 0) / arr.length;
  return Math.sqrt(variance);
}

/**
 * Dual-track anomaly detector:
 *  Track 1 (Dynamic): Rolling 4-period median + MAD robust Z-score + baseline magnitude gate.
 *  Track 2 (Static Redline, optional): Hard business thresholds to prevent Baseline Poisoning
 *          during multi-period crises (e.g., Olist 2018-03 delay rate >= 10% or ROI <= 4.0).
 */
export function detectAnomalies(
  periods: string[],
  values: number[],
  opts: {
    zThreshold?: number;
    relThreshold?: number;
    absThreshold?: number | null;
    window?: number;
    enableStaticRedline?: boolean;
    staticHigh?: number | null;
    staticLow?: number | null;
  } = {}
): AnomalyPoint[] {
  const zThreshold = opts.zThreshold ?? 2.2;
  const relThreshold = opts.relThreshold ?? 0.12;
  const absThreshold = opts.absThreshold ?? null;
  const win = opts.window ?? 4;
  const enableStatic = opts.enableStaticRedline ?? false;
  const staticHigh = opts.staticHigh ?? null;
  const staticLow = opts.staticLow ?? null;

  return periods.map((p, i) => {
    const v = values[i];
    const prev = i > 0 ? values[i - 1] : null;
    const delta = prev !== null ? v - prev : null;
    const relDelta = prev !== null && Math.abs(prev) > 1e-12 ? (v - prev) / Math.abs(prev) : null;

    let zScore = 0;
    let baselineMedian = v;
    if (i >= 2) {
      const hist = values.slice(Math.max(0, i - win), i);
      baselineMedian = median(hist);
      const mad = median(hist.map((x) => Math.abs(x - baselineMedian)));
      let scale = 1.4826 * mad;
      if (scale < 1e-9) {
        scale = stdPop(hist);
      }
      const minFloor =
        absThreshold !== null ? 0.25 : Math.max(Math.abs(baselineMedian) * 0.02, 1e-6);
      scale = Math.max(scale, minFloor);
      zScore = (v - baselineMedian) / scale;
    }

    const baselineRel =
      Math.abs(baselineMedian) > 1e-12
        ? Math.abs(v - baselineMedian) / Math.abs(baselineMedian)
        : 0;
    const baselineAbs = Math.abs(v - baselineMedian);
    const baselineMagHit =
      absThreshold !== null ? baselineAbs >= absThreshold : baselineRel >= relThreshold;

    const zHit = i >= 2 && Math.abs(zScore) >= zThreshold && baselineMagHit;
    const staticHighHit = enableStatic && staticHigh !== null && v >= staticHigh;
    const staticLowHit = enableStatic && staticLow !== null && v <= staticLow;
    const staticHit = staticHighHit || staticLowHit;

    let status: AnomalyStatus = 'NORMAL';
    let triggerReason: AnomalyTriggerReason = 'NONE';

    if (zHit && staticHit) {
      status = staticHighHit ? 'ANOMALY_HIGH' : staticLowHit ? 'ANOMALY_LOW' : zScore > 0 ? 'ANOMALY_HIGH' : 'ANOMALY_LOW';
      triggerReason = 'BOTH';
    } else if (zHit) {
      status = zScore > 0 ? 'ANOMALY_HIGH' : 'ANOMALY_LOW';
      triggerReason = 'Z_SCORE';
    } else if (staticHit) {
      status = staticHighHit ? 'ANOMALY_HIGH' : 'ANOMALY_LOW';
      triggerReason = 'STATIC_REDLINE';
    }

    return {
      period: p,
      value: roundTo(v, 4),
      prev_value: prev !== null ? roundTo(prev, 4) : null,
      delta: delta !== null ? roundTo(delta, 4) : null,
      rel_delta_pct: relDelta !== null ? roundTo(relDelta * 100, 2) : null,
      baseline_median: roundTo(baselineMedian, 4),
      z_score: roundTo(zScore, 2),
      status,
      trigger_reason: triggerReason,
    };
  });
}

/**
 * Exact LMDI (Logarithmic Mean Divisia Index) multiplicative factor decomposition.
 * Residue-free (sum of factor contributions === totalCurr - totalPrev) & order-independent.
 */
export function lmdiDecompose(
  factors: Array<{ key: string; label: string; prev: number; curr: number }>,
  totalPrev: number,
  totalCurr: number
): LmdiResult {
  const totalDelta = totalCurr - totalPrev;
  if (
    totalPrev <= 0 ||
    totalCurr <= 0 ||
    factors.some((f) => f.prev <= 0 || f.curr <= 0)
  ) {
    return {
      method: 'LMDI',
      valid: false,
      reason: 'LMDI 要求总指标及全部乘积因子严格大于 0；存在非正值时应改用加法拆解。',
      total_prev: roundTo(totalPrev, 2),
      total_curr: roundTo(totalCurr, 2),
      total_delta: roundTo(totalDelta, 2),
      factors: [],
      top_driver: null,
      top_aligned_driver: null,
      residual: null,
    };
  }

  const logMean =
    Math.abs(totalCurr - totalPrev) < 1e-12
      ? totalPrev
      : (totalCurr - totalPrev) / (Math.log(totalCurr) - Math.log(totalPrev));

  let sumContrib = 0;
  const items = factors.map((f) => {
    const contrib = logMean * Math.log(f.curr / f.prev);
    sumContrib += contrib;
    const pctChange = (f.curr / f.prev - 1) * 100;
    const shareOfDelta = Math.abs(totalDelta) > 1e-9 ? (contrib / totalDelta) * 100 : 0;
    return {
      key: f.key,
      label: f.label,
      prev: roundTo(f.prev, 6),
      curr: roundTo(f.curr, 6),
      pct_change: roundTo(pctChange, 2),
      contribution: roundTo(contrib, 2),
      share_of_delta_pct: roundTo(shareOfDelta, 2),
    };
  });

  const residual = totalDelta - sumContrib;
  const sortedAbs = [...items].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  const aligned = items
    .filter((x) => x.contribution * totalDelta > 0)
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

  return {
    method: 'LMDI',
    valid: true,
    total_prev: roundTo(totalPrev, 2),
    total_curr: roundTo(totalCurr, 2),
    total_delta: roundTo(totalDelta, 2),
    total_pct_change: roundTo((totalCurr / totalPrev - 1) * 100, 2),
    factors: items,
    top_driver: sortedAbs[0]?.key ?? null,
    top_aligned_driver: aligned[0]?.key ?? sortedAbs[0]?.key ?? null,
    residual: roundTo(residual, 6),
  };
}

/**
 * Exact additive decomposition for signed/negative-capable metrics (e.g. Net Profit, Olist 3-way bad rate).
 */
export function additiveDecompose(
  components: Array<{ key: string; label: string; prev: number; curr: number; sign: 1 | -1 }>,
  totalPrev: number,
  totalCurr: number
): AdditiveResult {
  const totalDelta = totalCurr - totalPrev;
  let sumContrib = 0;

  const items = components.map((c) => {
    const rawDelta = c.curr - c.prev;
    const contrib = c.sign * rawDelta;
    sumContrib += contrib;
    const pctChange =
      Math.abs(c.prev) > 1e-9 ? ((c.curr - c.prev) / Math.abs(c.prev)) * 100 : null;
    const shareOfDelta = Math.abs(totalDelta) > 1e-9 ? (contrib / totalDelta) * 100 : 0;
    return {
      key: c.key,
      label: c.label,
      sign: c.sign,
      prev: roundTo(c.prev, 2),
      curr: roundTo(c.curr, 2),
      raw_delta: roundTo(rawDelta, 2),
      pct_change: pctChange !== null ? roundTo(pctChange, 2) : null,
      contribution: roundTo(contrib, 2),
      share_of_delta_pct: roundTo(shareOfDelta, 2),
    };
  });

  const residual = totalDelta - sumContrib;
  const sortedAbs = [...items].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  const aligned = items
    .filter((x) => x.contribution * totalDelta > 0)
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

  return {
    method: 'ADDITIVE',
    valid: true,
    total_prev: roundTo(totalPrev, 2),
    total_curr: roundTo(totalCurr, 2),
    total_delta: roundTo(totalDelta, 2),
    total_pct_change:
      Math.abs(totalPrev) > 1e-9 ? roundTo((totalDelta / Math.abs(totalPrev)) * 100, 2) : null,
    components: items,
    top_driver: sortedAbs[0]?.key ?? null,
    top_aligned_driver: aligned[0]?.key ?? sortedAbs[0]?.key ?? null,
    residual: roundTo(residual, 6),
  };
}

/**
 * Exact Kitagawa Rate-Effect vs Mix-Effect decomposition + Simpson's Paradox Guardrail.
 */
export function kitagawaDecompose(
  dimensionName: string,
  groups: Array<{
    entity: string;
    num_prev: number;
    den_prev: number;
    num_curr: number;
    den_curr: number;
  }>,
  scale = 100.0
): KitagawaResult {
  const denPrevTotal = groups.reduce((s, g) => s + g.den_prev, 0);
  const denCurrTotal = groups.reduce((s, g) => s + g.den_curr, 0);
  const numPrevTotal = groups.reduce((s, g) => s + g.num_prev, 0);
  const numCurrTotal = groups.reduce((s, g) => s + g.num_curr, 0);

  if (denPrevTotal <= 0 || denCurrTotal <= 0) {
    return {
      dimension: dimensionName,
      valid: false,
      reason: '分母为 0，无法执行比率/结构双拆解。',
      total_prev: 0,
      total_curr: 0,
      total_delta: 0,
      rate_effect: 0,
      mix_effect: 0,
      residual: 0,
      simpson_paradox: false,
      opposite_subgroup_count: 0,
      valid_subgroup_count: 0,
      dominant_mix_shift_entity: null,
      groups: [],
    };
  }

  const totalPrev = (numPrevTotal / denPrevTotal) * scale;
  const totalCurr = (numCurrTotal / denCurrTotal) * scale;
  const totalDelta = totalCurr - totalPrev;

  let rateTotal = 0;
  let mixTotal = 0;
  let oppositeCount = 0;
  let validGroups = 0;

  const details = groups.map((g) => {
    const w0 = g.den_prev / denPrevTotal;
    const w1 = g.den_curr / denCurrTotal;
    const r0 = g.den_prev > 0 ? (g.num_prev / g.den_prev) * scale : 0;
    const r1 = g.den_curr > 0 ? (g.num_curr / g.den_curr) * scale : 0;

    const rateEff = 0.5 * (w0 + w1) * (r1 - r0);
    const mixEff = 0.5 * (r0 + r1) * (w1 - w0);
    rateTotal += rateEff;
    mixTotal += mixEff;

    const rDelta = r1 - r0;
    if (g.den_prev > 0 && g.den_curr > 0) {
      validGroups += 1;
      if (Math.abs(totalDelta) >= 0.3 && totalDelta * rDelta < 0) {
        oppositeCount += 1;
      }
    }

    return {
      entity: g.entity,
      weight_prev_pct: roundTo(w0 * 100, 2),
      weight_curr_pct: roundTo(w1 * 100, 2),
      weight_delta_pp: roundTo((w1 - w0) * 100, 2),
      rate_prev: roundTo(r0, 2),
      rate_curr: roundTo(r1, 2),
      rate_delta: roundTo(rDelta, 2),
      rate_effect: roundTo(rateEff, 3),
      mix_effect: roundTo(mixEff, 3),
      total_effect: roundTo(rateEff + mixEff, 3),
    };
  });

  const oppositeRatio = validGroups > 0 ? oppositeCount / validGroups : 0;
  const simpsonDetected =
    Math.abs(totalDelta) >= 0.3 &&
    oppositeRatio >= 0.75 &&
    totalDelta * rateTotal < 0 &&
    totalDelta * mixTotal > 0;

  const sortedDetails = [...details].sort(
    (a, b) => Math.abs(b.total_effect) - Math.abs(a.total_effect)
  );
  const dominantMix =
    details.length > 0
      ? [...details].sort((a, b) => Math.abs(b.weight_delta_pp) - Math.abs(a.weight_delta_pp))[0]
          .entity
      : null;

  return {
    dimension: dimensionName,
    valid: true,
    total_prev: roundTo(totalPrev, 2),
    total_curr: roundTo(totalCurr, 2),
    total_delta: roundTo(totalDelta, 2),
    rate_effect: roundTo(rateTotal, 2),
    mix_effect: roundTo(mixTotal, 2),
    residual: roundTo(totalDelta - (rateTotal + mixTotal), 6),
    simpson_paradox: simpsonDetected,
    opposite_subgroup_count: oppositeCount,
    valid_subgroup_count: validGroups,
    dominant_mix_shift_entity: dominantMix,
    groups: sortedDetails,
  };
}

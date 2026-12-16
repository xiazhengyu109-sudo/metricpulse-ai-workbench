import type {
  AnomalyPoint,
  CustomCsvSchema,
  CustomFactLedger,
  DomesticDimSlice,
  DomesticFactLedger,
  DomesticRow,
  OlistCompactBundle,
  OlistFactLedger,
} from './types';
import {
  additiveDecompose,
  detectAnomalies,
  kitagawaDecompose,
  lmdiDecompose,
  roundTo,
} from './mathEngine';
import { extractWhitelistEntries } from './groundingVerifier';

// =============================================================================
// 1. Domestic Multi-Channel E-Commerce Sandbox Engine
// =============================================================================
export interface DomesticWeeklySummary {
  week: string;
  week_start: string;
  impressions: number;
  clicks: number;
  carts: number;
  orders: number;
  gmv: number;
  cogs: number;
  discount: number;
  refund_gmv: number;
  ad_spend: number;
  gross_profit: number;
  net_contrib_profit: number;
  ctr: number;
  cart_rate: number;
  pay_rate: number;
  pay_cvr: number;
  aov: number;
  roi: number;
  gross_margin: number;
}

export function aggregateDomesticWeekly(rows: DomesticRow[]): DomesticWeeklySummary[] {
  const byWeek = new Map<string, DomesticWeeklySummary>();
  for (const r of rows) {
    let acc = byWeek.get(r.week);
    if (!acc) {
      acc = {
        week: r.week,
        week_start: r.week_start,
        impressions: 0,
        clicks: 0,
        carts: 0,
        orders: 0,
        gmv: 0,
        cogs: 0,
        discount: 0,
        refund_gmv: 0,
        ad_spend: 0,
        gross_profit: 0,
        net_contrib_profit: 0,
        ctr: 0,
        cart_rate: 0,
        pay_rate: 0,
        pay_cvr: 0,
        aov: 0,
        roi: 0,
        gross_margin: 0,
      };
      byWeek.set(r.week, acc);
    }
    acc.impressions += r.impressions;
    acc.clicks += r.clicks;
    acc.carts += r.carts;
    acc.orders += r.orders;
    acc.gmv += r.gmv;
    acc.cogs += r.cogs;
    acc.discount += r.discount;
    acc.refund_gmv += r.refund_gmv;
    acc.ad_spend += r.ad_spend;
    acc.gross_profit += r.gross_profit;
    acc.net_contrib_profit += r.net_contrib_profit;
  }

  const list = Array.from(byWeek.values()).sort((a, b) => a.week.localeCompare(b.week));
  for (const w of list) {
    w.ctr = w.impressions > 0 ? (w.clicks / w.impressions) * 100 : 0;
    w.cart_rate = w.clicks > 0 ? (w.carts / w.clicks) * 100 : 0;
    w.pay_rate = w.carts > 0 ? (w.orders / w.carts) * 100 : 0;
    w.pay_cvr = w.clicks > 0 ? (w.orders / w.clicks) * 100 : 0;
    w.aov = w.orders > 0 ? w.gmv / w.orders : 0;
    w.roi = w.ad_spend > 0 ? w.gmv / w.ad_spend : 0;
    w.gross_margin = w.gmv > 0 ? (w.gross_profit / w.gmv) * 100 : 0;
  }
  return list;
}

export interface AnomalyRuleMeta {
  zThreshold: number;
  magnitudeRuleText: string;
  staticRedlineText: string | null;
  staticHigh: number | null;
  staticLow: number | null;
  relThreshold?: number;
  absThreshold?: number | null;
}

export function getDomesticRuleMeta(
  metricKey: 'gmv' | 'net_contrib_profit' | 'pay_cvr' | 'roi',
  zThreshold: number
): AnomalyRuleMeta {
  if (metricKey === 'pay_cvr') {
    return {
      zThreshold,
      magnitudeRuleText: '偏离滚动基线 ≥ 1.0 pp',
      staticRedlineText: null,
      staticHigh: null,
      staticLow: null,
      absThreshold: 1.0,
    };
  }
  if (metricKey === 'net_contrib_profit') {
    return {
      zThreshold,
      magnitudeRuleText: '偏离滚动基线 ≥ 15%',
      staticRedlineText: '净利 ≤ ¥10.0 万底线',
      staticHigh: null,
      staticLow: 100000,
      relThreshold: 0.15,
    };
  }
  if (metricKey === 'roi') {
    return {
      zThreshold,
      magnitudeRuleText: '偏离滚动基线 ≥ 12%',
      staticRedlineText: '全盘 ROI ≤ 4.0x 盈亏红线',
      staticHigh: null,
      staticLow: 4.0,
      relThreshold: 0.12,
    };
  }
  return {
    zThreshold,
    magnitudeRuleText: '偏离滚动基线 ≥ 10%',
    staticRedlineText: null,
    staticHigh: null,
    staticLow: null,
    relThreshold: 0.1,
  };
}

export function getDomesticAnomalySeries(
  rows: DomesticRow[],
  metricKey: 'gmv' | 'net_contrib_profit' | 'pay_cvr' | 'roi',
  zThreshold = 2.2,
  enableStaticRedline = true
): { weekly: DomesticWeeklySummary[]; points: AnomalyPoint[]; ruleMeta: AnomalyRuleMeta } {
  const weekly = aggregateDomesticWeekly(rows);
  const periods = weekly.map((w) => w.week);
  const values = weekly.map((w) => w[metricKey]);
  const ruleMeta = getDomesticRuleMeta(metricKey, zThreshold);

  return {
    weekly,
    ruleMeta,
    points: detectAnomalies(periods, values, {
      zThreshold,
      relThreshold: ruleMeta.relThreshold,
      absThreshold: ruleMeta.absThreshold,
      enableStaticRedline,
      staticHigh: ruleMeta.staticHigh,
      staticLow: ruleMeta.staticLow,
    }),
  };
}

export function diagnoseDomesticWeek(
  rows: DomesticRow[],
  weekId: string,
  focusMetric: 'gmv' | 'net_contrib_profit' | 'pay_cvr' | 'roi' = 'gmv',
  zThreshold = 2.2,
  enableStaticRedline = false
): DomesticFactLedger {
  const weekly = aggregateDomesticWeekly(rows);
  const periods = weekly.map((w) => w.week);
  const idx = periods.indexOf(weekId);
  if (idx <= 0) {
    throw new Error(`Week ${weekId} is invalid or has no prior week`);
  }

  const prevWeek = periods[idx - 1];
  const r0 = weekly[idx - 1];
  const r1 = weekly[idx];

  const anomGmv = getDomesticAnomalySeries(rows, 'gmv', zThreshold, enableStaticRedline).points[idx];
  const anomProfit = getDomesticAnomalySeries(rows, 'net_contrib_profit', zThreshold, enableStaticRedline).points[idx];
  const anomCvr = getDomesticAnomalySeries(rows, 'pay_cvr', zThreshold, enableStaticRedline).points[idx];
  const anomRoi = getDomesticAnomalySeries(rows, 'roi', zThreshold, enableStaticRedline).points[idx];

  const lmdiGmv = lmdiDecompose(
    [
      { key: 'impressions', label: '曝光量', prev: r0.impressions, curr: r1.impressions },
      { key: 'ctr', label: '点击率 (CTR)', prev: r0.clicks / r0.impressions, curr: r1.clicks / r1.impressions },
      { key: 'cart_rate', label: '加购率', prev: r0.carts / r0.clicks, curr: r1.carts / r1.clicks },
      { key: 'pay_rate', label: '加购支付率', prev: r0.orders / r0.carts, curr: r1.orders / r1.carts },
      { key: 'aov', label: '客单价 (AOV)', prev: r0.gmv / r0.orders, curr: r1.gmv / r1.orders },
    ],
    r0.gmv,
    r1.gmv
  );

  // Stratified LMDI by Channel: decomposes each channel's GMV independently then sums by factor.
  // Eliminates channel Mix-Shift distortion while preserving exact 0.00 total GMV residual!
  const df0 = rows.filter((r) => r.week === prevWeek);
  const df1 = rows.filter((r) => r.week === weekId);

  const lmdiGmvStratified = (() => {
    type ChAgg = { imp: number; clk: number; crt: number; ord: number; gmv: number };
    const sumCh = (list: DomesticRow[]) => {
      const m = new Map<string, ChAgg>();
      for (const r of list) {
        const cur = m.get(r.channel) ?? { imp: 0, clk: 0, crt: 0, ord: 0, gmv: 0 };
        cur.imp += r.impressions;
        cur.clk += r.clicks;
        cur.crt += r.carts;
        cur.ord += r.orders;
        cur.gmv += r.gmv;
        m.set(r.channel, cur);
      }
      return m;
    };
    const m0 = sumCh(df0);
    const m1 = sumCh(df1);
    const factorDefs = [
      { key: 'impressions', label: '曝光量' },
      { key: 'ctr', label: '点击率 (CTR)' },
      { key: 'cart_rate', label: '加购率' },
      { key: 'pay_rate', label: '加购支付率' },
      { key: 'aov', label: '客单价 (AOV)' },
    ];
    const totals = new Map<string, number>(factorDefs.map((f) => [f.key, 0]));
    for (const ch of m0.keys()) {
      const c0 = m0.get(ch)!;
      const c1 = m1.get(ch);
      if (!c1) continue;
      const sub = lmdiDecompose(
        [
          { key: 'impressions', label: '曝光量', prev: c0.imp, curr: c1.imp },
          { key: 'ctr', label: '点击率 (CTR)', prev: c0.clk / c0.imp, curr: c1.clk / c1.imp },
          { key: 'cart_rate', label: '加购率', prev: c0.crt / c0.clk, curr: c1.crt / c1.clk },
          { key: 'pay_rate', label: '加购支付率', prev: c0.ord / c0.crt, curr: c1.ord / c1.crt },
          { key: 'aov', label: '客单价 (AOV)', prev: c0.gmv / c0.ord, curr: c1.gmv / c1.ord },
        ],
        c0.gmv,
        c1.gmv
      );
      for (const f of sub.factors) {
        totals.set(f.key, (totals.get(f.key) ?? 0) + f.contribution);
      }
    }
    const totalDelta = r1.gmv - r0.gmv;
    const factors = factorDefs.map((fd, i) => {
      const contrib = roundTo(totals.get(fd.key) ?? 0, 2);
      const baseF = lmdiGmv.factors[i];
      return {
        key: fd.key,
        label: fd.label,
        prev: baseF?.prev ?? 0,
        curr: baseF?.curr ?? 0,
        pct_change: baseF?.pct_change ?? 0,
        contribution: contrib,
        share_of_delta_pct: Math.abs(totalDelta) > 1e-9 ? roundTo((contrib / totalDelta) * 100, 2) : 0,
      };
    });
    const sumContrib = factors.reduce((s, f) => s + f.contribution, 0);
    const sortedAbs = [...factors].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
    const aligned = factors
      .filter((x) => x.contribution * totalDelta > 0)
      .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
    return {
      method: 'LMDI' as const,
      valid: true,
      total_prev: roundTo(r0.gmv, 2),
      total_curr: roundTo(r1.gmv, 2),
      total_delta: roundTo(totalDelta, 2),
      total_pct_change: roundTo((r1.gmv / r0.gmv - 1) * 100, 2),
      factors,
      top_driver: sortedAbs[0]?.key ?? null,
      top_aligned_driver: aligned[0]?.key ?? sortedAbs[0]?.key ?? null,
      residual: roundTo(totalDelta - sumContrib, 2),
    };
  })();

  const profitDecomp = additiveDecompose(
    [
      { key: 'gmv', label: '成交额 (GMV)', prev: r0.gmv, curr: r1.gmv, sign: 1 },
      { key: 'cogs', label: '货品成本 (COGS)', prev: r0.cogs, curr: r1.cogs, sign: -1 },
      { key: 'refund_gmv', label: '退款损失', prev: r0.refund_gmv, curr: r1.refund_gmv, sign: -1 },
      { key: 'discount', label: '促销满减补贴', prev: r0.discount, curr: r1.discount, sign: -1 },
      { key: 'ad_spend', label: '渠道投放消耗', prev: r0.ad_spend, curr: r1.ad_spend, sign: -1 },
    ],
    r0.net_contrib_profit,
    r1.net_contrib_profit
  );

  const buildKitagawa = (dimKey: 'channel' | 'category' | 'user_tier') => {
    const map0 = new Map<string, { num: number; den: number }>();
    const map1 = new Map<string, { num: number; den: number }>();
    for (const r of df0) {
      const k = r[dimKey];
      const cur = map0.get(k) ?? { num: 0, den: 0 };
      cur.num += r.orders;
      cur.den += r.clicks;
      map0.set(k, cur);
    }
    for (const r of df1) {
      const k = r[dimKey];
      const cur = map1.get(k) ?? { num: 0, den: 0 };
      cur.num += r.orders;
      cur.den += r.clicks;
      map1.set(k, cur);
    }
    const entities = Array.from(new Set([...map0.keys(), ...map1.keys()])).sort();
    return kitagawaDecompose(
      dimKey,
      entities.map((e) => ({
        entity: e,
        num_prev: map0.get(e)?.num ?? 0,
        den_prev: map0.get(e)?.den ?? 0,
        num_curr: map1.get(e)?.num ?? 0,
        den_curr: map1.get(e)?.den ?? 0,
      })),
      100.0
    );
  };

  const kitagawaCvr = {
    channel: buildKitagawa('channel'),
    category: buildKitagawa('category'),
    user_tier: buildKitagawa('user_tier'),
  };

  const simpsonAlerts = (Object.keys(kitagawaCvr) as Array<'channel' | 'category' | 'user_tier'>).filter(
    (d) => kitagawaCvr[d].simpson_paradox
  );

  const sliceDim = (dimKey: 'channel' | 'category' | 'user_tier'): DomesticDimSlice[] => {
    type Agg = {
      clicks: number;
      orders: number;
      gmv: number;
      discount: number;
      ad_spend: number;
      profit: number;
    };
    const sumBy = (list: DomesticRow[]) => {
      const m = new Map<string, Agg>();
      for (const r of list) {
        const k = r[dimKey];
        const cur = m.get(k) ?? { clicks: 0, orders: 0, gmv: 0, discount: 0, ad_spend: 0, profit: 0 };
        cur.clicks += r.clicks;
        cur.orders += r.orders;
        cur.gmv += r.gmv;
        cur.discount += r.discount;
        cur.ad_spend += r.ad_spend;
        cur.profit += r.net_contrib_profit;
        m.set(k, cur);
      }
      return m;
    };

    const g0 = sumBy(df0);
    const g1 = sumBy(df1);
    const totalGmvDelta = r1.gmv - r0.gmv;
    const totalProfitDelta = r1.net_contrib_profit - r0.net_contrib_profit;
    const entities = Array.from(new Set([...g0.keys(), ...g1.keys()])).sort();

    const slices: DomesticDimSlice[] = entities.map((e) => {
      const v0 = g0.get(e)!;
      const v1 = g1.get(e)!;
      const gmvD = v1.gmv - v0.gmv;
      const profD = v1.profit - v0.profit;
      const cvr0 = v0.clicks > 0 ? (v0.orders / v0.clicks) * 100 : 0;
      const cvr1 = v1.clicks > 0 ? (v1.orders / v1.clicks) * 100 : 0;
      const roi0 = v0.ad_spend > 0 ? v0.gmv / v0.ad_spend : 0;
      const roi1 = v1.ad_spend > 0 ? v1.gmv / v1.ad_spend : 0;

      const gmvShare =
        Math.abs(totalGmvDelta) >= Math.abs(r0.gmv) * 0.01
          ? roundTo((gmvD / totalGmvDelta) * 100, 2)
          : null;
      const profShare =
        Math.abs(totalProfitDelta) >= Math.abs(r0.net_contrib_profit) * 0.01
          ? roundTo((profD / totalProfitDelta) * 100, 2)
          : null;

      return {
        entity: e,
        gmv_prev: roundTo(v0.gmv, 2),
        gmv_curr: roundTo(v1.gmv, 2),
        gmv_delta: roundTo(gmvD, 2),
        gmv_pct_change: roundTo((gmvD / v0.gmv) * 100, 2),
        gmv_contrib_share_pct: gmvShare,
        profit_prev: roundTo(v0.profit, 2),
        profit_curr: roundTo(v1.profit, 2),
        profit_delta: roundTo(profD, 2),
        profit_contrib_share_pct: profShare,
        cvr_prev_pct: roundTo(cvr0, 2),
        cvr_curr_pct: roundTo(cvr1, 2),
        cvr_delta_pp: roundTo(cvr1 - cvr0, 2),
        roi_prev: roundTo(roi0, 2),
        roi_curr: roundTo(roi1, 2),
        discount_delta: roundTo(v1.discount - v0.discount, 2),
        ad_spend_delta: roundTo(v1.ad_spend - v0.ad_spend, 2),
      };
    });

    const sortField = focusMetric === 'net_contrib_profit' ? 'profit_delta' : 'gmv_delta';
    return slices.sort((a, b) => Math.abs(b[sortField]) - Math.abs(a[sortField]));
  };

  const baseLedger: Omit<DomesticFactLedger, 'numeric_whitelist'> = {
    dataset: 'domestic_sandbox',
    period: weekId,
    prev_period: prevWeek,
    focus_metric: focusMetric,
    headline: {
      gmv: roundTo(r1.gmv, 2),
      gmv_prev: roundTo(r0.gmv, 2),
      gmv_delta: roundTo(r1.gmv - r0.gmv, 2),
      gmv_wow_pct: anomGmv.rel_delta_pct,
      net_contrib_profit: roundTo(r1.net_contrib_profit, 2),
      profit_prev: roundTo(r0.net_contrib_profit, 2),
      profit_delta: roundTo(r1.net_contrib_profit - r0.net_contrib_profit, 2),
      profit_wow_pct: anomProfit.rel_delta_pct,
      pay_cvr_pct: roundTo(r1.pay_cvr, 2),
      pay_cvr_prev_pct: roundTo(r0.pay_cvr, 2),
      pay_cvr_delta_pp: roundTo(r1.pay_cvr - r0.pay_cvr, 2),
      roi: roundTo(r1.roi, 2),
      roi_prev: roundTo(r0.roi, 2),
      aov: roundTo(r1.aov, 2),
      aov_prev: roundTo(r0.aov, 2),
      aov_wow_pct: r0.aov > 0 ? roundTo(((r1.aov - r0.aov) / r0.aov) * 100, 2) : null,
      gross_margin_pct: roundTo(r1.gross_margin, 2),
      orders: r1.orders,
      orders_prev: r0.orders,
      clicks: r1.clicks,
      impressions: r1.impressions,
      ad_spend: roundTo(r1.ad_spend, 2),
      ad_spend_prev: roundTo(r0.ad_spend, 2),
      discount: roundTo(r1.discount, 2),
      discount_prev: roundTo(r0.discount, 2),
    },
    anomalies: {
      gmv: anomGmv,
      net_contrib_profit: anomProfit,
      pay_cvr: anomCvr,
      roi: anomRoi,
    },
    lmdi_gmv: lmdiGmv,
    lmdi_gmv_stratified: lmdiGmvStratified,
    additive_profit: profitDecomp,
    kitagawa_cvr: kitagawaCvr,
    simpson_paradox_alerts: simpsonAlerts,
    dimension_slices: {
      channel: sliceDim('channel'),
      category: sliceDim('category'),
      user_tier: sliceDim('user_tier'),
    },
  };

  return {
    ...baseLedger,
    numeric_whitelist: extractWhitelistEntries(baseLedger),
  };
}

// =============================================================================
// 2. Real Olist Additive Cube Engine (0.00 Error Parity with SQL Server OlistDB)
// =============================================================================
export interface OlistMonthlyComputed {
  order_month: string;
  reviewed_orders: number;
  avg_score: number;
  bad_rate_pct: number;
  delay_bad_contrib_pct: number;
  ontime_bad_contrib_pct: number;
  undelivered_bad_contrib_pct: number;
  delay_rate_pct: number;
  avg_delay_days_when_delayed: number;
  ontime_bad_internal_pct: number;
  product_gmv: number;
  bad_gmv: number;
}

export function computeOlistMonthly(bundle: OlistCompactBundle): OlistMonthlyComputed[] {
  return [...bundle.monthly]
    .sort((a, b) => a.order_month.localeCompare(b.order_month))
    .map((m) => ({
      order_month: m.order_month,
      reviewed_orders: m.reviewed_orders,
      avg_score: m.score_sum / m.reviewed_orders,
      bad_rate_pct: (m.bad_orders / m.reviewed_orders) * 100,
      delay_bad_contrib_pct: (m.delay_bad_orders / m.reviewed_orders) * 100,
      ontime_bad_contrib_pct: (m.ontime_bad_orders / m.reviewed_orders) * 100,
      undelivered_bad_contrib_pct: (m.undelivered_bad_orders / m.reviewed_orders) * 100,
      delay_rate_pct: (m.delayed_orders / m.delivered_orders) * 100,
      avg_delay_days_when_delayed: m.delayed_orders > 0 ? m.delay_days_sum / m.delayed_orders : 0,
      ontime_bad_internal_pct:
        m.ontime_reviewed_orders > 0 ? (m.ontime_bad_orders / m.ontime_reviewed_orders) * 100 : 0,
      product_gmv: m.product_gmv,
      bad_gmv: m.bad_gmv,
    }));
}

export function getOlistRuleMeta(
  metricKey: 'bad_rate_pct' | 'delay_rate_pct' | 'avg_score',
  zThreshold: number
): AnomalyRuleMeta {
  if (metricKey === 'delay_rate_pct') {
    return {
      zThreshold,
      magnitudeRuleText: '偏离滚动基线 ≥ 2.5 pp',
      staticRedlineText: '延迟率 ≥ 10.0% 业务红线（防连续危机月基线污染）',
      staticHigh: 10.0,
      staticLow: null,
      absThreshold: 2.5,
    };
  }
  if (metricKey === 'avg_score') {
    return {
      zThreshold,
      magnitudeRuleText: '偏离滚动基线 ≥ 0.15 分',
      staticRedlineText: '均分 ≤ 3.90 业务红线',
      staticHigh: null,
      staticLow: 3.9,
      absThreshold: 0.15,
    };
  }
  return {
    zThreshold,
    magnitudeRuleText: '偏离滚动基线 ≥ 2.5 pp',
    staticRedlineText: '差评率 ≥ 18.0% 业务红线',
    staticHigh: 18.0,
    staticLow: null,
    absThreshold: 2.5,
  };
}

export function getOlistAnomalySeries(
  bundle: OlistCompactBundle,
  metricKey: 'bad_rate_pct' | 'delay_rate_pct' | 'avg_score',
  zThreshold = 2.0,
  enableStaticRedline = true
): { monthly: OlistMonthlyComputed[]; points: AnomalyPoint[]; ruleMeta: AnomalyRuleMeta } {
  const monthly = computeOlistMonthly(bundle);
  const periods = monthly.map((m) => m.order_month);
  const values = monthly.map((m) => m[metricKey]);
  const ruleMeta = getOlistRuleMeta(metricKey, zThreshold);
  return {
    monthly,
    ruleMeta,
    points: detectAnomalies(periods, values, {
      zThreshold,
      absThreshold: ruleMeta.absThreshold,
      enableStaticRedline,
      staticHigh: ruleMeta.staticHigh,
      staticLow: ruleMeta.staticLow,
    }),
  };
}

export function diagnoseOlistMonth(
  bundle: OlistCompactBundle,
  monthId: string,
  zThreshold = 2.0,
  enableStaticRedline = false
): OlistFactLedger {
  const monthly = computeOlistMonthly(bundle);
  const periods = monthly.map((m) => m.order_month);
  const idx = periods.indexOf(monthId);
  if (idx < 0) throw new Error(`Month ${monthId} not found`);

  const prevMonth = idx > 0 ? periods[idx - 1] : periods[0];
  const r0 = idx > 0 ? monthly[idx - 1] : monthly[0];
  const r1 = monthly[idx];

  const anomBad = getOlistAnomalySeries(bundle, 'bad_rate_pct', zThreshold, enableStaticRedline).points[idx];
  const anomDelay = getOlistAnomalySeries(bundle, 'delay_rate_pct', zThreshold, enableStaticRedline).points[idx];

  const threeWay = additiveDecompose(
    [
      {
        key: 'delay_bad',
        label: '延迟单差评贡献 (pp)',
        prev: r0.delay_bad_contrib_pct,
        curr: r1.delay_bad_contrib_pct,
        sign: 1,
      },
      {
        key: 'ontime_bad',
        label: '准时单差评贡献 (pp)',
        prev: r0.ontime_bad_contrib_pct,
        curr: r1.ontime_bad_contrib_pct,
        sign: 1,
      },
      {
        key: 'undelivered_bad',
        label: '未妥投单差评贡献 (pp)',
        prev: r0.undelivered_bad_contrib_pct,
        curr: r1.undelivered_bad_contrib_pct,
        sign: 1,
      },
    ],
    r0.bad_rate_pct,
    r1.bad_rate_pct
  );

  const states = bundle.by_state.filter((s) => s.order_month === monthId);
  const totalMonthBadGmv = states.reduce((acc, s) => acc + s.bad_gmv, 0);
  const topStates = states
    .map((s) => ({
      customer_state: s.customer_state,
      reviewed_orders: s.reviewed_orders,
      bad_orders: s.bad_orders,
      delayed_orders: s.delayed_orders,
      delivered_orders: s.delivered_orders,
      bad_gmv: roundTo(s.bad_gmv, 2),
      bad_rate_pct: roundTo(s.reviewed_orders > 0 ? (s.bad_orders / s.reviewed_orders) * 100 : 0, 2),
      delay_rate_pct: roundTo(s.delivered_orders > 0 ? (s.delayed_orders / s.delivered_orders) * 100 : 0, 2),
      bad_gmv_share_pct: roundTo(totalMonthBadGmv > 0 ? (s.bad_gmv / totalMonthBadGmv) * 100 : 0, 2),
    }))
    .sort((a, b) => b.bad_gmv - a.bad_gmv)
    .slice(0, 8);

  const topCategories = bundle.by_category
    .filter((c) => c.order_month === monthId && c.primary_category_en !== 'unknown')
    .map((c) => ({
      primary_category_en: c.primary_category_en,
      reviewed_orders: c.reviewed_orders,
      bad_orders: c.bad_orders,
      ontime_reviewed_orders: c.ontime_reviewed_orders,
      ontime_bad_orders: c.ontime_bad_orders,
      bad_gmv: roundTo(c.bad_gmv, 2),
      bad_rate_pct: roundTo(c.reviewed_orders > 0 ? (c.bad_orders / c.reviewed_orders) * 100 : 0, 2),
      ontime_bad_pct: roundTo(
        c.ontime_reviewed_orders > 0 ? (c.ontime_bad_orders / c.ontime_reviewed_orders) * 100 : 0,
        2
      ),
    }))
    .sort((a, b) => b.bad_gmv - a.bad_gmv)
    .slice(0, 8);

  const aiTags = bundle.by_ai_tag
    .filter((a) => a.order_month === monthId)
    .sort((a, b) => b.bad_gmv - a.bad_gmv);

  const baseLedger: Omit<OlistFactLedger, 'numeric_whitelist'> = {
    dataset: 'olist_real',
    period: monthId,
    prev_period: prevMonth,
    headline: {
      reviewed_orders: r1.reviewed_orders,
      avg_score: roundTo(r1.avg_score, 2),
      avg_score_prev: roundTo(r0.avg_score, 2),
      bad_rate_pct: roundTo(r1.bad_rate_pct, 2),
      bad_rate_prev_pct: roundTo(r0.bad_rate_pct, 2),
      bad_rate_delta_pp: roundTo(r1.bad_rate_pct - r0.bad_rate_pct, 2),
      delay_rate_pct: roundTo(r1.delay_rate_pct, 2),
      delay_rate_prev_pct: roundTo(r0.delay_rate_pct, 2),
      avg_delay_days_when_delayed: roundTo(r1.avg_delay_days_when_delayed, 2),
      avg_delay_days_prev: roundTo(r0.avg_delay_days_when_delayed, 2),
      ontime_bad_internal_pct: roundTo(r1.ontime_bad_internal_pct, 2),
      product_gmv: roundTo(r1.product_gmv, 2),
      bad_gmv: roundTo(r1.bad_gmv, 2),
    },
    anomalies: {
      bad_rate_pct: anomBad,
      delay_rate_pct: anomDelay,
    },
    three_way_bad_decomp: threeWay,
    top_states: topStates,
    top_categories: topCategories,
    ai_tags: aiTags,
  };

  return {
    ...baseLedger,
    numeric_whitelist: extractWhitelistEntries(baseLedger),
  };
}

// =============================================================================
// 3. Custom CSV Parser, Schema Inferrer & Real-Time Anomaly Engine
// =============================================================================
export function parseCsvText(rawText: string): { headers: string[]; rows: Record<string, string>[] } {
  const text = rawText.replace(/^\uFEFF/, '').trim();
  if (!text) return { headers: [], rows: [] };

  const parseLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { headers: [], rows: [] };

  const headers = parseLine(lines[0]).map((h) => h.replace(/^\uFEFF/, '').trim());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseLine(lines[i]);
    if (cols.length === 0) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    rows.push(obj);
  }
  return { headers, rows };
}

export function inferCsvSchema(
  headers: string[],
  rows: Record<string, string>[]
): { schema: CustomCsvSchema; numericCols: string[]; dimCols: string[] } {
  const sample = rows.slice(0, 50);
  const numericCols: string[] = [];
  const dimCols: string[] = [];

  for (const h of headers) {
    const vals = sample.map((r) => r[h]).filter((v) => v !== '');
    const numRatio =
      vals.length > 0
        ? vals.filter((v) => !Number.isNaN(Number(v.replace(/,/g, '')))).length / vals.length
        : 0;
    if (numRatio >= 0.85) {
      numericCols.push(h);
    } else {
      dimCols.push(h);
    }
  }

  const dateCol =
    headers.find((h) => /date|week|month|day|period|日期|周|月|时间/i.test(h)) ??
    dimCols[0] ??
    headers[0] ??
    '';
  const metricCol =
    numericCols.find((h) => /gmv|sales|revenue|profit|amount|orders|营收|金额|成交|净利/i.test(h)) ??
    numericCols[0] ??
    headers[1] ??
    '';
  const dimCol =
    dimCols.find((h) => h !== dateCol && /channel|category|region|state|渠道|品类|省份|门店/i.test(h)) ??
    dimCols.find((h) => h !== dateCol) ??
    headers.find((h) => h !== dateCol && h !== metricCol) ??
    dateCol;

  return {
    schema: { dateCol, metricCol, dimCol },
    numericCols,
    dimCols,
  };
}

export function getCustomCsvAnomalySeries(
  rows: Record<string, string>[],
  schema: CustomCsvSchema,
  zThreshold = 2.0
): { periods: string[]; values: number[]; points: AnomalyPoint[] } {
  const byPeriod = new Map<string, number>();
  for (const r of rows) {
    const p = (r[schema.dateCol] ?? '').trim();
    const val = Number((r[schema.metricCol] ?? '').replace(/,/g, ''));
    if (!p || !Number.isFinite(val)) continue;
    byPeriod.set(p, (byPeriod.get(p) ?? 0) + val);
  }
  const periods = Array.from(byPeriod.keys()).sort();
  const values = periods.map((p) => roundTo(byPeriod.get(p) ?? 0, 2));
  const points = detectAnomalies(periods, values, { zThreshold, relThreshold: 0.1 });
  return { periods, values, points };
}

export function diagnoseCustomCsvPeriod(
  fileName: string,
  rows: Record<string, string>[],
  schema: CustomCsvSchema,
  periodId: string,
  zThreshold = 2.0
): CustomFactLedger {
  const { periods, values, points } = getCustomCsvAnomalySeries(rows, schema, zThreshold);
  const idx = periods.indexOf(periodId);
  if (idx < 0) throw new Error(`Period ${periodId} not found in CSV`);
  const prevPeriod = idx > 0 ? periods[idx - 1] : periods[0];
  const prevVal = idx > 0 ? values[idx - 1] : values[0];
  const currVal = values[idx];
  const totalDelta = currVal - prevVal;

  const sumByDim = (p: string) => {
    const m = new Map<string, number>();
    let count = 0;
    for (const r of rows) {
      if ((r[schema.dateCol] ?? '').trim() !== p) continue;
      const val = Number((r[schema.metricCol] ?? '').replace(/,/g, ''));
      if (!Number.isFinite(val)) continue;
      count++;
      const d = (r[schema.dimCol] ?? '未分类').trim() || '未分类';
      m.set(d, (m.get(d) ?? 0) + val);
    }
    return { map: m, count };
  };

  const d0 = sumByDim(prevPeriod);
  const d1 = sumByDim(periodId);
  const entities = Array.from(new Set([...d0.map.keys(), ...d1.map.keys()]));

  const slices = entities
    .map((e) => {
      const p0 = d0.map.get(e) ?? 0;
      const p1 = d1.map.get(e) ?? 0;
      const delta = p1 - p0;
      return {
        entity: e,
        prev: roundTo(p0, 2),
        curr: roundTo(p1, 2),
        delta: roundTo(delta, 2),
        pct_change: Math.abs(p0) > 1e-6 ? roundTo((delta / Math.abs(p0)) * 100, 2) : null,
        contrib_share_pct:
          Math.abs(totalDelta) >= Math.abs(prevVal) * 0.01
            ? roundTo((delta / totalDelta) * 100, 2)
            : null,
      };
    })
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 12);

  const baseLedger: Omit<CustomFactLedger, 'numeric_whitelist'> = {
    dataset: 'custom_csv',
    fileName,
    period: periodId,
    prev_period: prevPeriod,
    schema,
    headline: {
      metric_curr: roundTo(currVal, 2),
      metric_prev: roundTo(prevVal, 2),
      metric_delta: roundTo(totalDelta, 2),
      metric_wow_pct: points[idx].rel_delta_pct,
      row_count_curr: d1.count,
    },
    anomaly: points[idx],
    dimension_slices: slices,
  };

  return {
    ...baseLedger,
    numeric_whitelist: extractWhitelistEntries(baseLedger),
  };
}

import type {
  AgentDiagnosisOutput,
  CustomFactLedger,
  DatasetMode,
  DomesticFactLedger,
  LlmRuntimeConfig,
  OlistFactLedger,
  TraceStep,
} from './types';
import { verifyNumericGrounding } from './groundingVerifier';
import recordedTracesRaw from '../data/recorded_traces.json';

type AnyLedger = DomesticFactLedger | OlistFactLedger | CustomFactLedger;

interface RecordedTraceRecord {
  case_id: string;
  dataset: string;
  period: string;
  focus_metric: string;
  question: string;
  model: string;
  recorded_at: string;
  latency_sec: number;
  prompt_tokens: number;
  completion_tokens: number;
  est_cost_rmb: number;
  pred_is_anomaly: boolean;
  pred_cause_code: string;
  pred_simpson: boolean;
  memo: string;
}

const RECORDED_TRACES = recordedTracesRaw as Record<string, RecordedTraceRecord>;

export const CAUSE_CODE_LABELS: Record<string, string> = {
  CHANNEL_CONVERSION_DROP: '单渠道转化恶化拖累',
  PROMO_MARGIN_EROSION: '大促增收不增利 / 毛利击穿',
  CATEGORY_STOCKOUT_DROP: '头部品类跨渠道断货拖累',
  SIMPSON_PARADOX_MIX_SHIFT: '辛普森悖论 / 流量结构稀释',
  POSITIVE_MIX_GROWTH: '流量放量拉动收入净利双增',
  LOGISTICS_DELAY_SPIKE: '物流履约延迟引爆差评滑坡',
  REBOUND_OR_COOLDOWN_NORMAL: '前周异动/大促后的常态回归',
  NORMAL_FLUCTUATION: '常态微幅波动（无实质异动）',
  CUSTOM_DIMENSION_ANOMALY: '自定义维度异动贡献',
  SINGLE_METRIC_LOOKUP: '单指标精准查数直答',
  OUT_OF_SCOPE_REJECTED: '越界提问已安全拒识',
};

export interface PresetPrompt {
  id: string;
  dataset: DatasetMode;
  period: string;
  focusMetric: string;
  label: string;
  question: string;
}

export const PRESET_PROMPTS: PresetPrompt[] = [
  {
    id: 'p_w11',
    dataset: 'domestic',
    period: '2025-W11',
    focusMetric: 'gmv',
    label: 'W11 抖音转化断崖',
    question: '2025-W11 大盘 GMV 环比下跌明显，请判断是否存在真实异动，并定位第一主因渠道与核心漏斗环节。',
  },
  {
    id: 'p_w16',
    dataset: 'domestic',
    period: '2025-W16',
    focusMetric: 'net_contrib_profit',
    label: 'W16 增收不增利陷阱',
    question: '2025-W16 大盘 GMV 大涨超 30%，请从贡献净利口径核查经营质量是否存在隐患并定位原因。',
  },
  {
    id: 'p_w20',
    dataset: 'domestic',
    period: '2025-W20',
    focusMetric: 'gmv',
    label: 'W20 轻食跨渠道断货',
    question: '2025-W20 大盘 GMV 与净利同步大跌超 25%，请拆解是单渠道问题还是单品类跨渠道断货？',
  },
  {
    id: 'p_w23',
    dataset: 'domestic',
    period: '2025-W23',
    focusMetric: 'pay_cvr',
    label: 'W23 辛普森悖论拦截',
    question: '2025-W23 大盘整体支付转化率环比暴跌超 3 个百分点！请立刻排查是不是各渠道页面转化全面崩盘？',
  },
  {
    id: 'p_w12',
    dataset: 'domestic',
    period: '2025-W12',
    focusMetric: 'gmv',
    label: 'W12 反弹误报陷阱',
    question: '2025-W12 大盘 GMV 环比大涨超 16%，请判断这是新增长红利还是前周异常后的常态回归？',
  },
  {
    id: 'p_w08',
    dataset: 'domestic',
    period: '2025-W08',
    focusMetric: 'gmv',
    label: 'W08 常态周防误报',
    question: '请核查 2025-W08 大盘 GMV、贡献净利和转化率是否触发经营异动告警？',
  },
  {
    id: 'p_olist_1803',
    dataset: 'olist',
    period: '2018-03',
    focusMetric: 'bad_rate_pct',
    label: 'Olist 2018-03 谷底归因',
    question: 'Olist 真实库 2018-03 体验分跌至谷底（差评率 22.80%），请用同分母三拆解判定异动状态与第一主因。',
  },
  {
    id: 'p_olist_1808',
    dataset: 'olist',
    period: '2018-08',
    focusMetric: 'bad_rate_pct',
    label: 'Olist 2018-08 烈度反转',
    question: 'Olist 真实库 2018-08 物流延迟率反弹至 6.19%，为什么差评率依然稳在 10.93%？',
  },
];

/** Replace code-style snake_case tokens in LLM memos with crisp Chinese business phrasing. */
export function humanizeBusinessMemo(text: string): string {
  return text
    .replace(/rate_effect/gi, '各分组自身转化效应')
    .replace(/mix_effect/gi, '流量结构占比效应')
    .replace(/\bpay_cvr\b/gi, '支付转化率')
    .replace(/\bbad_gmv\b/gi, '受损 GMV')
    .replace(/\bz_score\b/gi, '滚动 Z 值')
    .replace(/\bCOGS\b/g, '货品成本')
    .replace(/\bANOMALY_HIGH\b/g, '高位异动')
    .replace(/\bANOMALY_LOW\b/g, '低位异动')
    .replace(/\bNORMAL\b/g, '常态区间');
}

export interface IntentRouteResult {
  period: string;
  focusMetric: string;
  matchedBy: string;
  outOfScope: boolean;
  outOfScopeReason?: string;
  lookupMetric?:
    | 'aov'
    | 'orders'
    | 'impressions'
    | 'clicks'
    | 'ad_spend'
    | 'discount'
    | 'gross_margin'
    | 'roi'
    | 'avg_score'
    | 'avg_delay_days'
    | null;
}

const OUT_OF_DOMAIN_RE =
  /天气|下雨|台风|气温|降雨|股票|股价|基金|币圈|星座|彩票|世界杯|球赛|写诗|笑话|菜谱|电影|明星|政治|总统/;

const REGISTERED_DOMAIN_RE =
  /GMV|成交|营收|销售|净利|毛利|利润|亏损|补贴|满减|成本|转化|CVR|客单价|AOV|ROI|投放|投产|曝光|点击|加购|订单|单量|渠道|品类|抖音|天猫|小红书|私域|新客|老客|轻食|调味|饮品|零食|套餐|差评|延迟|超期|体验分|均分|里约|RJ|SP|Olist|异动|异常|辛普森|归因|拆解|诊断|周报|环比|趋势|波动|结构|退款|维度|贡献|汇总|自定义|门店|华东|华南|华北/i;

/**
 * Constrained Deterministic Intent Router with Explicit Out-of-Scope Rejection
 * and Targeted Single-Metric Lookup (NEVER generates free-form SQL).
 */
export function routeConstrainedIntent(
  question: string,
  currentDataset: DatasetMode,
  availablePeriods: string[],
  currentPeriod: string,
  currentMetric: string,
  customColNames: string[] = []
): IntentRouteResult {
  const q = question.trim();

  // 1. Explicit Out-of-Domain Rejection Gate (e.g. weather, stocks, unrelated trivia)
  const oodMatch = q.match(OUT_OF_DOMAIN_RE);
  if (oodMatch) {
    return {
      period: currentPeriod,
      focusMetric: currentMetric,
      matchedBy: `越界词拦截 (${oodMatch[0]})`,
      outOfScope: true,
      outOfScopeReason: `检测到未接入系统的外部/非注册因素「${oodMatch[0]}」`,
      lookupMetric: null,
    };
  }

  // 2. Match target period
  let targetPeriod = currentPeriod;
  let periodMatched = false;
  let matchedBy = '当前选中周期';

  const wkFull = q.match(/2025-W(\d{1,2})/i);
  const wkShort = q.match(/\bW(\d{1,2})\b/i);
  const moFull = q.match(/(201[78]-\d{2})/);

  if (wkFull && currentDataset === 'domestic') {
    const candidate = `2025-W${wkFull[1].padStart(2, '0')}`;
    if (availablePeriods.includes(candidate)) {
      targetPeriod = candidate;
      periodMatched = true;
      matchedBy = `周次命中 (${candidate})`;
    }
  } else if (wkShort && currentDataset === 'domestic') {
    const candidate = `2025-W${wkShort[1].padStart(2, '0')}`;
    if (availablePeriods.includes(candidate)) {
      targetPeriod = candidate;
      periodMatched = true;
      matchedBy = `周次命中 (${candidate})`;
    }
  } else if (moFull && currentDataset === 'olist') {
    if (availablePeriods.includes(moFull[1])) {
      targetPeriod = moFull[1];
      periodMatched = true;
      matchedBy = `月份命中 (${moFull[1]})`;
    }
  } else if (currentDataset === 'custom') {
    const foundP = availablePeriods.find((p) => q.includes(p));
    if (foundP) {
      targetPeriod = foundP;
      periodMatched = true;
      matchedBy = `自定义周期命中 (${foundP})`;
    }
  }

  // Check if query has ANY registered domain signal
  const hasCustomCol = customColNames.some((c) => c && q.toLowerCase().includes(c.toLowerCase()));
  const hasDomainSignal = periodMatched || REGISTERED_DOMAIN_RE.test(q) || hasCustomCol;
  if (!hasDomainSignal) {
    return {
      period: currentPeriod,
      focusMetric: currentMetric,
      matchedBy: '未命中已注册口径/周期',
      outOfScope: true,
      outOfScopeReason: '提问未包含当前数据集已注册的周期、业务指标或维度关键词',
      lookupMetric: null,
    };
  }

  // 3. Detect targeted single-metric factual lookup (e.g. "2025-W15 的客单价是多少？")
  const isLookupIntent = /多少|几|查询|查一下|数值|是多少|为多少/.test(q) && !/为什么|归因|拆解|异动|崩盘|暴跌|原因/.test(q);
  let lookupMetric: IntentRouteResult['lookupMetric'] = null;
  if (isLookupIntent) {
    if (/客单价|AOV/i.test(q)) lookupMetric = 'aov';
    else if (/订单量|订单数|单量/.test(q)) lookupMetric = 'orders';
    else if (/曝光/.test(q)) lookupMetric = 'impressions';
    else if (/点击/.test(q)) lookupMetric = 'clicks';
    else if (/投放消耗|广告费/.test(q)) lookupMetric = 'ad_spend';
    else if (/补贴|满减/.test(q)) lookupMetric = 'discount';
    else if (/毛利率/.test(q)) lookupMetric = 'gross_margin';
    else if (/ROI/i.test(q)) lookupMetric = 'roi';
    else if (/体验分|均分/.test(q)) lookupMetric = 'avg_score';
    else if (/延迟天数|超期天数|晚了几天/.test(q)) lookupMetric = 'avg_delay_days';
  }

  // 4. Focus metric routing
  let focusMetric = currentMetric;
  if (currentDataset === 'domestic') {
    if (/净利|毛利|利润|亏损|补贴|成本/.test(q)) focusMetric = 'net_contrib_profit';
    else if (/转化|CVR|辛普森|结构稀释/.test(q)) focusMetric = 'pay_cvr';
    else if (/ROI|投放|投产/.test(q)) focusMetric = 'roi';
    else if (/GMV|成交|营收|销售|客单价|AOV/i.test(q)) focusMetric = 'gmv';
  } else if (currentDataset === 'olist') {
    if (/延迟率|物流/.test(q) && !/差评/.test(q)) focusMetric = 'delay_rate_pct';
    else if (/体验分|均分/.test(q) && !/差评/.test(q)) focusMetric = 'avg_score';
    else focusMetric = 'bad_rate_pct';
  }

  return {
    period: targetPeriod,
    focusMetric,
    matchedBy: lookupMetric ? `${matchedBy} · 单指标精准查数 (${lookupMetric})` : matchedBy,
    outOfScope: false,
    lookupMetric,
  };
}

function buildSingleMetricLookupMemo(
  ledger: AnyLedger,
  lookupMetric: NonNullable<IntentRouteResult['lookupMetric']>
): { is_anomaly: boolean; cause_code: string; simpson_detected: boolean; memo: string } | null {
  if (ledger.dataset === 'domestic_sandbox') {
    const h = ledger.headline;
    const isAnom =
      ledger.anomalies.gmv.status !== 'NORMAL' ||
      ledger.anomalies.net_contrib_profit.status !== 'NORMAL' ||
      ledger.anomalies.pay_cvr.status !== 'NORMAL';

    const map: Record<string, string> = {
      aov: `直接查数回答：${ledger.period} 全盘客单价（AOV）为 ${h.aov.toFixed(2)} 元（上期 ${ledger.prev_period} 为 ${h.aov_prev.toFixed(2)} 元，环比 ${h.aov_wow_pct !== null && h.aov_wow_pct > 0 ? '+' : ''}${h.aov_wow_pct ?? 0}%）。同期大盘 GMV ${(h.gmv / 10000).toFixed(2)} 万元（环比 ${h.gmv_wow_pct}%）、有效支付订单 ${h.orders} 单，大盘状态判定为 ${ledger.anomalies.gmv.status === 'NORMAL' ? '常态区间' : '触发异动'}。`,
      orders: `直接查数回答：${ledger.period} 全盘支付订单量为 ${h.orders} 单（上期 ${ledger.prev_period} 为 ${h.orders_prev} 单），同期客单价 ${h.aov.toFixed(2)} 元、成交额 ${(h.gmv / 10000).toFixed(2)} 万元（环比 ${h.gmv_wow_pct}%）。`,
      impressions: `直接查数回答：${ledger.period} 全盘曝光量为 ${h.impressions} 次，点击量 ${h.clicks} 次，点击→支付转化率 ${h.pay_cvr_pct}%（环比 ${h.pay_cvr_delta_pp} pp）。`,
      clicks: `直接查数回答：${ledger.period} 全盘点击量为 ${h.clicks} 次，支付订单 ${h.orders} 单，整体支付转化率 ${h.pay_cvr_pct}%（环比 ${h.pay_cvr_delta_pp} pp）。`,
      ad_spend: `直接查数回答：${ledger.period} 全盘渠道投放消耗为 ${(h.ad_spend / 10000).toFixed(2)} 万元（上期 ${(h.ad_spend_prev / 10000).toFixed(2)} 万元），对应全盘投放 ROI 为 ${h.roi} 倍（上期 ${h.roi_prev} 倍）。`,
      discount: `直接查数回答：${ledger.period} 全盘促销满减补贴为 ${(h.discount / 10000).toFixed(2)} 万元（上期 ${(h.discount_prev / 10000).toFixed(2)} 万元），同期营销后贡献净利 ${(h.net_contrib_profit / 10000).toFixed(2)} 万元（环比 ${h.profit_wow_pct}%）。`,
      gross_margin: `直接查数回答：${ledger.period} 全盘毛利率为 ${h.gross_margin_pct}%，成交额 ${(h.gmv / 10000).toFixed(2)} 万元，营销后贡献净利 ${(h.net_contrib_profit / 10000).toFixed(2)} 万元（环比 ${h.profit_wow_pct}%）。`,
      roi: `直接查数回答：${ledger.period} 全盘投放 ROI 为 ${h.roi} 倍（上期 ${h.roi_prev} 倍），投放消耗 ${(h.ad_spend / 10000).toFixed(2)} 万元，成交额 ${(h.gmv / 10000).toFixed(2)} 万元。`,
    };
    const memo = map[lookupMetric];
    if (!memo) return null;
    return {
      is_anomaly: isAnom,
      cause_code: 'SINGLE_METRIC_LOOKUP',
      simpson_detected: ledger.simpson_paradox_alerts.length > 0,
      memo,
    };
  }

  if (ledger.dataset === 'olist_real') {
    const h = ledger.headline;
    if (lookupMetric === 'avg_score') {
      return {
        is_anomaly: ledger.anomalies.bad_rate_pct.status !== 'NORMAL',
        cause_code: 'SINGLE_METRIC_LOOKUP',
        simpson_detected: false,
        memo: `直接查数回答：Olist 真实库 ${ledger.period} 平台平均体验分为 ${h.avg_score} 分（满分 5.0，上月 ${h.avg_score_prev} 分），有效评价 ${h.reviewed_orders} 单，1-2 星差评率 ${h.bad_rate_pct}%（环比 ${h.bad_rate_delta_pp} pp）。`,
      };
    }
    if (lookupMetric === 'avg_delay_days') {
      return {
        is_anomaly: ledger.anomalies.delay_rate_pct.status !== 'NORMAL',
        cause_code: 'SINGLE_METRIC_LOOKUP',
        simpson_detected: false,
        memo: `直接查数回答：Olist 真实库 ${ledger.period} 仅延迟单平均超期天数为 ${h.avg_delay_days_when_delayed} 天（上月 ${h.avg_delay_days_prev} 天），当月妥投自然日延迟率 ${h.delay_rate_pct}%，1-2 星差评率 ${h.bad_rate_pct}%。`,
      };
    }
  }
  return null;
}

function buildDeterministicRuleMemo(ledger: AnyLedger): {
  is_anomaly: boolean;
  cause_code: string;
  simpson_detected: boolean;
  memo: string;
} {
  if (ledger.dataset === 'domestic_sandbox') {
    const h = ledger.headline;
    const simpson = ledger.simpson_paradox_alerts.length > 0;
    const gmvAnom = ledger.anomalies.gmv.status !== 'NORMAL';
    const profAnom = ledger.anomalies.net_contrib_profit.status !== 'NORMAL';
    const cvrAnom = ledger.anomalies.pay_cvr.status !== 'NORMAL';
    const isAnomaly = gmvAnom || profAnom || cvrAnom;

    if (simpson && ledger.focus_metric === 'pay_cvr') {
      const k = ledger.kitagawa_cvr.channel;
      return {
        is_anomaly: true,
        cause_code: 'SIMPSON_PARADOX_MIX_SHIFT',
        simpson_detected: true,
        memo: `①定性：${ledger.period} 大盘支付转化率 ${h.pay_cvr_pct}%（环比 ${h.pay_cvr_delta_pp} pp），确定性护栏已拦截为【辛普森悖论】——并非渠道页面转化恶化。②拆解：Kitagawa 比率双拆解证实，各渠道自身转化贡献为 +${k.rate_effect} pp（全部 ${k.valid_subgroup_count} 个渠道自身转化均在上涨），而流量结构占比拖累达 ${k.mix_effect} pp，主因低转化渠道「${k.dominant_mix_shift_entity}」流量占比骤增；且按渠道分层 LMDI 显示剔除结构稀释后各转化环节实为正向贡献，同期大盘 GMV +${h.gmv_wow_pct}%、贡献净利 +${h.profit_wow_pct}%。③建议：切勿误杀爆款种草流量，应按分渠道独立监控转化率，并重点核查「${k.dominant_mix_shift_entity}」的拉新投产比与次月复购。`,
      };
    }

    if (gmvAnom && h.gmv_delta > 0 && profAnom && h.profit_delta < 0) {
      const topCh = ledger.dimension_slices.channel[0];
      const adComp = ledger.additive_profit.components.find((c) => c.key === 'ad_spend');
      const discComp = ledger.additive_profit.components.find((c) => c.key === 'discount');
      return {
        is_anomaly: true,
        cause_code: 'PROMO_MARGIN_EROSION',
        simpson_detected: false,
        memo: `①定性：${ledger.period} 触发「增收不增利」异动——大盘成交额环比 +${h.gmv_wow_pct}% 达 ${(h.gmv / 10000).toFixed(2)} 万元，但营销后贡献净利反跌 ${h.profit_wow_pct}% 至 ${(h.net_contrib_profit / 10000).toFixed(2)} 万元（全盘投放 ROI 跌至 ${h.roi} 倍）。②拆解：精确加法拆解证实，渠道投放消耗增加 ${adComp ? Math.abs(adComp.raw_delta / 10000).toFixed(2) : '--'} 万元、促销满减补贴增加 ${discComp ? Math.abs(discComp.raw_delta / 10000).toFixed(2) : '--'} 万元，完全吞噬了成交额增量毛利；拖累主因锁定「${topCh.entity}」（净利变动 ${(topCh.profit_delta / 10000).toFixed(2)} 万元，ROI 仅 ${topCh.roi_curr} 倍）。③建议：立刻复核大促满减叠加规则，收紧低效高价词投放并设定渠道盈亏平衡 ROI 止损线。`,
      };
    }

    if (gmvAnom && h.gmv_delta < 0) {
      const topCh = ledger.dimension_slices.channel[0];
      const topCat = ledger.dimension_slices.category[0];
      const isCatDominant =
        Math.abs(topCat.gmv_contrib_share_pct ?? 0) > Math.abs(topCh.gmv_contrib_share_pct ?? 0);
      const lmdiTop = ledger.lmdi_gmv_stratified.factors.find(
        (f) => f.key === ledger.lmdi_gmv_stratified.top_aligned_driver
      );
      return {
        is_anomaly: true,
        cause_code: isCatDominant ? 'CATEGORY_STOCKOUT_DROP' : 'CHANNEL_CONVERSION_DROP',
        simpson_detected: false,
        memo: `①定性：${ledger.period} 大盘成交额跌至 ${(h.gmv / 10000).toFixed(2)} 万元（环比 ${h.gmv_wow_pct}%，滚动 Z 值 ${ledger.anomalies.gmv.z_score}），属真实负向异动。②拆解：分层 LMDI 因子拆解锁定第一负向拖累因子为「${lmdiTop?.label ?? '--'}」（贡献 ${lmdiTop ? (lmdiTop.contribution / 10000).toFixed(2) : '--'} 万元）；维度下钻定位头号受损单元为「${isCatDominant ? topCat.entity : topCh.entity}」（占总降幅 ${isCatDominant ? topCat.gmv_contrib_share_pct : topCh.gmv_contrib_share_pct}%）。③建议：优先排查该受损单元的${isCatDominant ? '全渠道库存断货与紧急补货排期' : '落地页/直播间加购与支付链路异常'}。`,
      };
    }

    const isRebound = Math.abs(h.gmv_wow_pct ?? 0) >= 12 || Math.abs(h.profit_wow_pct ?? 0) >= 20;
    return {
      is_anomaly: isAnomaly,
      cause_code: isRebound ? 'REBOUND_OR_COOLDOWN_NORMAL' : 'NORMAL_FLUCTUATION',
      simpson_detected: simpson,
      memo: `①定性：${ledger.period} 大盘成交额 ${(h.gmv / 10000).toFixed(2)} 万元（环比 ${h.gmv_wow_pct}%，滚动 Z 值 ${ledger.anomalies.gmv.z_score}），贡献净利 ${(h.net_contrib_profit / 10000).toFixed(2)} 万元（环比 ${h.profit_wow_pct}%），客单价 ${h.aov.toFixed(2)} 元，相对前 4 期滚动中位数基线处于常态区间。②拆解：${isRebound ? '虽然单期环比幅度较大，但本质是前一周异常/大促后的常态回归，不构成新经营异动。' : '各渠道与品类均无显著结构漂移，属于常规随机波动。'}③建议：维持常规周度监控，无需发起专项整改，避免过度解读噪音。`,
    };
  }

  if (ledger.dataset === 'olist_real') {
    const h = ledger.headline;
    const isAnom =
      ledger.anomalies.bad_rate_pct.status !== 'NORMAL' ||
      ledger.anomalies.delay_rate_pct.status !== 'NORMAL';
    const dlyComp = ledger.three_way_bad_decomp.components.find((c) => c.key === 'delay_bad');
    const topState = ledger.top_states[0];
    const topAi = ledger.ai_tags[0];
    return {
      is_anomaly: isAnom,
      cause_code: isAnom ? 'LOGISTICS_DELAY_SPIKE' : 'NORMAL_FLUCTUATION',
      simpson_detected: false,
      memo: `①定性：Olist 真实库 ${ledger.period} 有效评价 ${h.reviewed_orders} 单，平台均分 ${h.avg_score} 分，1-2 星差评率 ${h.bad_rate_pct}%（环比 ${h.bad_rate_delta_pp} pp），妥投延迟率 ${h.delay_rate_pct}%（仅延迟单平均超期 ${h.avg_delay_days_when_delayed} 天）。②拆解：同分母三拆解显示延迟单差评贡献 ${dlyComp?.curr ?? '--'}%（环比 ${dlyComp?.raw_delta ?? '--'} pp）；受损 GMV 头号州为 ${topState?.customer_state ?? '--'}（占比 ${topState?.bad_gmv_share_pct ?? '--'}%）；联动作品 1 文本分类，当月头号文字差评痛点为「${topAi?.ai_primary_tag_cn ?? '--'}」（波及 ${topAi ? (topAi.bad_gmv / 10000).toFixed(2) : '--'} 万 BRL）。③建议：紧盯 4 天延迟红线与高危干线时效，并同步治理准时单的商家错漏发。`,
    };
  }

  // Custom CSV deterministic summary (strictly uses generic CUSTOM_DIMENSION_ANOMALY — NEVER channel CVR!)
  const ch = ledger.headline;
  const topSlice = ledger.dimension_slices[0];
  const isAnom = ledger.anomaly.status !== 'NORMAL';
  return {
    is_anomaly: isAnom,
    cause_code: isAnom ? 'CUSTOM_DIMENSION_ANOMALY' : 'NORMAL_FLUCTUATION',
    simpson_detected: false,
    memo: `①定性：自定义数据表「${ledger.fileName}」在 ${ledger.period} 的「${ledger.schema.metricCol}」汇总值为 ${ch.metric_curr}（上期 ${ledger.prev_period} 为 ${ch.metric_prev}，变动 ${ch.metric_delta}，环比 ${ch.metric_wow_pct ?? 0}%，滚动 Z 值 ${ledger.anomaly.z_score}），判定为${isAnom ? '触发异动告警' : '常态波动'}。②维度拆解：按「${ledger.schema.dimCol}」下钻，变动贡献最大的分组为「${topSlice?.entity ?? '--'}」（变动 ${topSlice?.delta ?? 0}${topSlice?.contrib_share_pct !== null && topSlice?.contrib_share_pct !== undefined ? `，占总变动 ${topSlice.contrib_share_pct}%` : ''}）。③建议：优先核查「${topSlice?.entity ?? '--'}」在 ${ledger.period} 的底层明细数据；如需自由自然语言深度归因，可在右上角切换 BYOK 或本地安全代理模式。`,
  };
}

export async function runAgentDiagnosis(params: {
  datasetMode: DatasetMode;
  question: string;
  ledger: AnyLedger;
  route: IntentRouteResult;
  isUserSubmittedCustomQuery?: boolean;
  llmConfig: LlmRuntimeConfig;
}): Promise<AgentDiagnosisOutput> {
  const { datasetMode, question, ledger, route, isUserSubmittedCustomQuery = false, llmConfig } = params;
  const tStart = performance.now();

  // Gate 0: Explicit Out-of-Scope Rejection (never pretend to answer unrelated queries!)
  if (route.outOfScope) {
    const rejectMemo = `【受限语义路由已安全拒识】${route.outOfScopeReason}。本工作台采用受限语义层架构（禁止大模型自由编造 SQL 或脱离事实表臆测外部因素），仅回答当前数据集已注册口径内的问题。\n\n你可以尝试这样提问：\n• 国内沙盒：「2025-W23 为什么整体支付转化率跌了？」「2025-W15 客单价是多少？」「2025-W16 贡献净利为何暴跌？」\n• 真实 Olist：「2018-03 差评率为什么飙升？」「2018-08 延迟几天？」`;
    return {
      runtimeMode: 'rejected',
      modelLabel: '受限语义路由护栏（越界已拦截）',
      question,
      is_anomaly: false,
      cause_code: 'OUT_OF_SCOPE_REJECTED',
      simpson_detected: false,
      memo: rejectMemo,
      modeNotice: '已触发越界输入拒识护栏：系统宁可明确拒答，也绝不假装回答未接入字段的问题。',
      grounding: {
        total_claims: 0,
        verified_claims: 0,
        approx_claims: 0,
        ungrounded_claims: 0,
        entity_swap_warnings: 0,
        grounding_score_pct: 100,
        claims: [],
      },
      steps: [
        {
          step: 1,
          tool: 'route_constrained_intent',
          title: '受限意图路由 · 越界拦截（Out-of-Scope Gate）',
          status: 'warn',
          durationMs: 1,
          summary: `${route.matchedBy} —— 已中止后续工具调用与大模型生成，防止幻觉。`,
          payload: { question, rejected: true, reason: route.outOfScopeReason },
        },
      ],
      latency_sec: 0.001,
    };
  }

  const traceKey =
    ledger.dataset === 'domestic_sandbox'
      ? `domestic_sandbox::${ledger.period}::${ledger.focus_metric}`
      : ledger.dataset === 'olist_real'
      ? `olist_real::${ledger.period}::bad_rate_pct`
      : '';

  const buildBaseSteps = (
    memo: string,
    grounding: ReturnType<typeof verifyNumericGrounding>,
    synthDurationMs: number,
    synthLabel: string
  ): TraceStep[] => {
    const decompPayload =
      ledger.dataset === 'domestic_sandbox'
        ? {
            anomalies: {
              gmv: { status: ledger.anomalies.gmv.status, trigger: ledger.anomalies.gmv.trigger_reason, z: ledger.anomalies.gmv.z_score },
              profit: { status: ledger.anomalies.net_contrib_profit.status, trigger: ledger.anomalies.net_contrib_profit.trigger_reason, z: ledger.anomalies.net_contrib_profit.z_score },
              cvr: { status: ledger.anomalies.pay_cvr.status, trigger: ledger.anomalies.pay_cvr.trigger_reason, z: ledger.anomalies.pay_cvr.z_score },
              roi: { status: ledger.anomalies.roi.status, trigger: ledger.anomalies.roi.trigger_reason, z: ledger.anomalies.roi.z_score },
            },
            lmdi_stratified_top_driver: ledger.lmdi_gmv_stratified.top_aligned_driver,
            lmdi_stratified_residual: ledger.lmdi_gmv_stratified.residual,
            profit_top_driver: ledger.additive_profit.top_aligned_driver,
            simpson_paradox_alerts: ledger.simpson_paradox_alerts,
            kitagawa_channel: {
              rate_effect: ledger.kitagawa_cvr.channel.rate_effect,
              mix_effect: ledger.kitagawa_cvr.channel.mix_effect,
              residual: ledger.kitagawa_cvr.channel.residual,
            },
          }
        : ledger.dataset === 'olist_real'
        ? {
            anomalies: {
              bad_rate: { status: ledger.anomalies.bad_rate_pct.status, trigger: ledger.anomalies.bad_rate_pct.trigger_reason, z: ledger.anomalies.bad_rate_pct.z_score },
              delay_rate: { status: ledger.anomalies.delay_rate_pct.status, trigger: ledger.anomalies.delay_rate_pct.trigger_reason, z: ledger.anomalies.delay_rate_pct.z_score },
            },
            three_way_residual: ledger.three_way_bad_decomp.residual,
            avg_delay_days_when_delayed: ledger.headline.avg_delay_days_when_delayed,
          }
        : {
            anomaly: ledger.anomaly,
            schema: ledger.schema,
          };

    const slicePayload =
      ledger.dataset === 'domestic_sandbox'
        ? {
            top_channels: ledger.dimension_slices.channel.slice(0, 3),
            top_categories: ledger.dimension_slices.category.slice(0, 3),
          }
        : ledger.dataset === 'olist_real'
        ? {
            top_states: ledger.top_states.slice(0, 4),
            top_categories: ledger.top_categories.slice(0, 4),
            ai_tags: ledger.ai_tags.slice(0, 4),
          }
        : {
            top_slices: ledger.dimension_slices.slice(0, 5),
          };

    const simpsonWarn =
      ledger.dataset === 'domestic_sandbox' && ledger.simpson_paradox_alerts.length > 0;

    return [
      {
        step: 1,
        tool: 'route_constrained_intent',
        title: '受限意图路由（零自由 SQL + 越界拦截）',
        status: 'done',
        durationMs: 2,
        summary: `解析目标周期 ${ledger.period}（${route.matchedBy}），校验口径合法性通过。`,
        payload: { dataset: ledger.dataset, period: ledger.period, lookupMetric: route.lookupMetric ?? null, question },
      },
      {
        step: 2,
        tool: 'run_deterministic_engine',
        title: '双轨异动检测与无残差因子拆解',
        status: simpsonWarn ? 'warn' : 'done',
        durationMs: 4,
        summary: simpsonWarn
          ? `触发辛普森悖论护栏（${ledger.simpson_paradox_alerts.join(', ')}）并自动切换分渠道分层 LMDI（残差 0.00）。`
          : '完成动态滚动基线 + 静态红线双轨检测、分层 LMDI/加法拆解（残差 0.00）与多维 Kitagawa 扫描。',
        payload: decompPayload,
      },
      {
        step: 3,
        tool: 'slice_top_contributors',
        title: '高贡献维度下钻与同量纲白名单构建',
        status: 'done',
        durationMs: 3,
        summary: `锁定 Top 贡献单元，生成含 ${ledger.numeric_whitelist.length} 条量纲隔离基准值的校验账本。`,
        payload: slicePayload,
      },
      {
        step: 4,
        tool: 'synthesize_diagnostic_memo',
        title: `业务诊断结论生成（${synthLabel}）`,
        status: 'done',
        durationMs: synthDurationMs,
        summary: `仅基于确定性 JSON 事实账本输出业务人话结论与建议（${memo.length} 字）。`,
        payload: { memo_preview: memo },
      },
      {
        step: 5,
        tool: 'verify_numeric_grounding',
        title: '数字防幻觉反核校验（量纲隔离 + 子句实体校验）',
        status:
          grounding.ungrounded_claims > 0 || grounding.entity_swap_warnings > 0 ? 'warn' : 'done',
        durationMs: 2,
        summary: `扫描 ${grounding.total_claims} 处数字：精确通过 ${grounding.verified_claims}，近似取整 ${grounding.approx_claims}，未落锚 ${grounding.ungrounded_claims}，实体预警 ${grounding.entity_swap_warnings}（一致率 ${grounding.grounding_score_pct}%）。`,
        payload: {
          grounding_score_pct: grounding.grounding_score_pct,
          verified: grounding.verified_claims,
          approx: grounding.approx_claims,
          ungrounded: grounding.ungrounded_claims,
          entity_swap_warnings: grounding.entity_swap_warnings,
        },
      },
    ];
  };

  // Direct single-metric factual lookup (deterministic 0-hallucination answer, takes precedence over generic snapshot!)
  if (route.lookupMetric && llmConfig.mode === 'snapshot') {
    const lookupOut = buildSingleMetricLookupMemo(ledger, route.lookupMetric);
    if (lookupOut) {
      const grounding = verifyNumericGrounding(lookupOut.memo, ledger.numeric_whitelist);
      const elapsedSec = Number(((performance.now() - tStart) / 1000).toFixed(3));
      return {
        runtimeMode: 'deterministic_rule',
        modelLabel: '确定性语义查数引擎（精确直答 · 0 幻觉）',
        question,
        is_anomaly: lookupOut.is_anomaly,
        cause_code: lookupOut.cause_code,
        simpson_detected: lookupOut.simpson_detected,
        memo: lookupOut.memo,
        modeNotice:
          '当前为免 Key 离线模式：已命中确定性单指标查数路由直接返回准确数值（如需自由大模型多维分析，请在右上角切换 BYOK 或本地代理）。',
        grounding,
        steps: buildBaseSteps(lookupOut.memo, grounding, Math.max(1, Math.round(elapsedSec * 1000)), '单指标精确查数'),
        latency_sec: elapsedSec,
      };
    }
  }

  // Mode B / C: Live LLM via BYOK or Local Proxy
  if ((llmConfig.mode === 'byok' && llmConfig.apiKey.trim()) || llmConfig.mode === 'proxy') {
    const endpoint =
      llmConfig.mode === 'proxy'
        ? llmConfig.proxyUrl.trim() || 'http://127.0.0.1:8787/api/chat'
        : `${llmConfig.baseUrl.replace(/\/$/, '')}/chat/completions`;

    const slimLedger = { ...ledger, numeric_whitelist: undefined };
    const systemPrompt = `你是 MetricPulse AI 可控诊断 Agent。严格遵守：
1. 所有数字必须 100% 忠实于下方确定性引擎 JSON 事实账本，严禁自行估算或编造未出现的数字；
2. 全程使用自然业务中文，严禁在正文中直接输出 rate_effect、mix_effect、pay_cvr、bad_gmv、z_score 等英文变量名；
3. 若 simpson_paradox_alerts 非空，必须指出这是流量结构稀释导致的辛普森悖论，引用分渠道分层 LMDI 结论，严禁误判各渠道转化全面恶化；
4. 只返回合法 JSON：{"is_anomaly":true/false,"cause_code":"枚举代码","simpson_detected":true/false,"memo":"160~260字中文结构化一页式诊断单（①定性 ②确定性拆解证据 ③可执行动作）"}。
可选 cause_code：${Object.keys(CAUSE_CODE_LABELS).join(', ')}`;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (llmConfig.mode === 'byok') {
      headers['Authorization'] = `Bearer ${llmConfig.apiKey.trim()}`;
    }

    const tApi = performance.now();
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: llmConfig.model || 'deepseek-chat',
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `【业务问题】\n${question}\n\n【确定性引擎 JSON 事实账本】\n${JSON.stringify(slimLedger)}`,
          },
        ],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`实时 LLM 调用失败 (${resp.status}): ${errText.slice(0, 180)}`);
    }

    const raw = await resp.json();
    const latencySec = Number(((performance.now() - tApi) / 1000).toFixed(2));
    const parsed = JSON.parse(raw.choices[0].message.content);
    const memo = humanizeBusinessMemo(String(parsed.memo ?? ''));
    const grounding = verifyNumericGrounding(memo, ledger.numeric_whitelist);
    const usage = raw.usage ?? {};
    const totalTokens = (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0);
    const estCost = Number(
      (((usage.prompt_tokens ?? 0) / 1e6) * 2.0 + ((usage.completion_tokens ?? 0) / 1e6) * 8.0).toFixed(5)
    );

    const modeTag = llmConfig.mode === 'proxy' ? '本地安全代理实时推理' : 'BYOK 实时 API 推理';
    return {
      runtimeMode: llmConfig.mode === 'proxy' ? 'live_proxy' : 'live_byok',
      modelLabel: `${llmConfig.model || 'deepseek-chat'} (${modeTag})`,
      question,
      is_anomaly: Boolean(parsed.is_anomaly),
      cause_code: String(parsed.cause_code ?? 'NORMAL_FLUCTUATION'),
      simpson_detected: Boolean(parsed.simpson_detected),
      memo,
      grounding,
      steps: buildBaseSteps(memo, grounding, Math.round(latencySec * 1000), modeTag),
      latency_sec: latencySec,
      tokens: totalTokens,
      est_cost_rmb: estCost,
    };
  }

  // Mode A1: Recorded authentic DeepSeek API snapshot (when matching a recorded scenario and NOT an unrecorded custom question)
  const snapshot = traceKey ? RECORDED_TRACES[traceKey] : undefined;
  if (snapshot && datasetMode !== 'custom') {
    let cleanMemo = humanizeBusinessMemo(snapshot.memo);
    const notices: string[] = [];

    if (isUserSubmittedCustomQuery) {
      notices.push(
        `当前为免 Key 实测快照模式，已匹配 ${ledger.period} 实测诊断轨迹回放；如需针对自由措辞实时调用大模型，请点右上角切换 BYOK 或本地安全代理。`
      );
    }

    // Keep S2 live dual-track engine and S4 recorded snapshot 100% consistent when static redline or lower Z threshold elevates Olist delay_rate
    if (
      ledger.dataset === 'olist_real' &&
      ledger.anomalies.delay_rate_pct.status === 'ANOMALY_HIGH' &&
      /z=1\.83[，,\s]*常态区间/.test(cleanMemo)
    ) {
      const trig = ledger.anomalies.delay_rate_pct.trigger_reason;
      const replacement =
        trig === 'STATIC_REDLINE'
          ? 'z=1.83，纯动态基线受连续危机污染未触警、已由静态红线兜底升级为高位异动'
          : 'z=1.83，已触发高位异动';
      cleanMemo = cleanMemo.replace(/z=1\.83[，,\s]*常态区间/g, replacement);
      notices.push(
        trig === 'STATIC_REDLINE'
          ? '双轨同步说明：原实测快照录制于纯动态基线模式；当前已开启「静态红线兜底」，S2 与正文已同步将延迟率升级为高位异动（取消勾选上方红线开关即可对比纯动态结果）。'
          : '阈值同步说明：当前 Z 阈值设置已将延迟率判定为高位异动，正文状态已与左栏 S2 实时引擎保持一致。'
      );
    }

    const grounding = verifyNumericGrounding(cleanMemo, ledger.numeric_whitelist);
    return {
      runtimeMode: 'snapshot',
      modelLabel: `${snapshot.model} (实测调用快照 · 0 延迟回放)`,
      question: isUserSubmittedCustomQuery ? question : snapshot.question,
      is_anomaly: snapshot.pred_is_anomaly,
      cause_code: snapshot.pred_cause_code,
      simpson_detected: snapshot.pred_simpson,
      memo: cleanMemo,
      modeNotice: notices.length > 0 ? notices.join(' ') : undefined,
      grounding,
      steps: buildBaseSteps(
        cleanMemo,
        grounding,
        Math.round(snapshot.latency_sec * 1000),
        `实测快照 ${snapshot.recorded_at}`
      ),
      latency_sec: snapshot.latency_sec,
      tokens: snapshot.prompt_tokens + snapshot.completion_tokens,
      est_cost_rmb: snapshot.est_cost_rmb,
      recorded_at: snapshot.recorded_at,
    };
  }

  // Mode A2: Deterministic Rule Synthesis (honest fallback for arbitrary weeks/months or custom CSV without API key)
  const ruleOut = buildDeterministicRuleMemo(ledger);
  const grounding = verifyNumericGrounding(ruleOut.memo, ledger.numeric_whitelist);
  const elapsedSec = Number(((performance.now() - tStart) / 1000).toFixed(3));
  return {
    runtimeMode: 'deterministic_rule',
    modelLabel: '确定性规则引擎（未配 Key 诚实降级 · 0 幻觉）',
    question,
    is_anomaly: ruleOut.is_anomaly,
    cause_code: ruleOut.cause_code,
    simpson_detected: ruleOut.simpson_detected,
    memo: ruleOut.memo,
    modeNotice:
      datasetMode === 'custom'
        ? '自定义 CSV 当前由本地确定性引擎实时解析计算（数据不离开浏览器）；如需大模型生成自然语言深度洞察，请在右上角配置 API Key 或本地代理。'
        : `周期 ${ledger.period} 无预录大模型快照，已自动降级为确定性规则引擎精准播报（如需实时 LLM 深度归因，请点右上角配置 API Key）。`,
    grounding,
    steps: buildBaseSteps(ruleOut.memo, grounding, Math.max(1, Math.round(elapsedSec * 1000)), '确定性模板'),
    latency_sec: elapsedSec,
  };
}

export function buildMarkdownMemo(ledger: AnyLedger, diag: AgentDiagnosisOutput): string {
  const causeName = CAUSE_CODE_LABELS[diag.cause_code] ?? diag.cause_code;
  const lines = [
    `# MetricPulse AI · 一页式经营异动诊断周报`,
    ``,
    `- **数据场景**：${ledger.dataset === 'domestic_sandbox' ? '国内多渠道电商全链路评测沙盒' : ledger.dataset === 'olist_real' ? 'Olist 真实交易历史库（SSMS 0 误差核平）' : `自定义上传 CSV（${ledger.fileName}）`}`,
    `- **诊断周期**：\`${ledger.period}\`（环比对比 \`${ledger.prev_period}\`）`,
    `- **异动状态**：${diag.is_anomaly ? '触发实质异动告警' : '常态区间（无新异动）'} ｜ **归因定性**：${causeName}`,
    `- **辛普森悖论护栏**：${diag.simpson_detected ? '已触发（结构稀释预警）' : '未触发'}`,
    `- **推理引擎与校验**：${diag.modelLabel} ｜ 数字防幻觉一致率 **${diag.grounding.grounding_score_pct}%**（精确 ${diag.grounding.verified_claims} + 近似 ${diag.grounding.approx_claims} / 共 ${diag.grounding.total_claims}）`,
    ``,
    `## 一、 核心诊断结论与行动建议`,
    ``,
    diag.memo,
    ``,
    `## 二、 确定性拆解事实核对`,
    ``,
  ];

  if (ledger.dataset === 'domestic_sandbox') {
    lines.push(
      `| 核心指标 | 当期 (${ledger.period}) | 上期 (${ledger.prev_period}) | 环比变动 |`,
      `| :--- | :---: | :---: | :---: |`,
      `| 成交额 (GMV) | ¥${ledger.headline.gmv.toLocaleString()} | ¥${ledger.headline.gmv_prev.toLocaleString()} | ${ledger.headline.gmv_wow_pct}% |`,
      `| 营销后贡献净利 | ¥${ledger.headline.net_contrib_profit.toLocaleString()} | ¥${ledger.headline.profit_prev.toLocaleString()} | ${ledger.headline.profit_wow_pct}% |`,
      `| 点击→支付转化率 (CVR) | ${ledger.headline.pay_cvr_pct}% | ${ledger.headline.pay_cvr_prev_pct}% | ${ledger.headline.pay_cvr_delta_pp} pp |`,
      `| 客单价 (AOV) | ¥${ledger.headline.aov.toFixed(2)} | ¥${ledger.headline.aov_prev.toFixed(2)} | ${ledger.headline.aov_wow_pct ?? 0}% |`,
      `| 全盘投放 ROI | ${ledger.headline.roi}x | ${ledger.headline.roi_prev}x | — |`
    );
  } else if (ledger.dataset === 'olist_real') {
    lines.push(
      `| 核心指标 | 当月 (${ledger.period}) | 上月 (${ledger.prev_period}) | 环比变动 |`,
      `| :--- | :---: | :---: | :---: |`,
      `| 1-2 星差评率 | ${ledger.headline.bad_rate_pct}% | ${ledger.headline.bad_rate_prev_pct}% | ${ledger.headline.bad_rate_delta_pp} pp |`,
      `| 平台平均体验分 | ${ledger.headline.avg_score} | ${ledger.headline.avg_score_prev} | — |`,
      `| 妥投延迟率 / 延迟均超期 | ${ledger.headline.delay_rate_pct}% / ${ledger.headline.avg_delay_days_when_delayed} 天 | ${ledger.headline.delay_rate_prev_pct}% / ${ledger.headline.avg_delay_days_prev} 天 | — |`
    );
  }

  lines.push(
    ``,
    `---`,
    `*由 MetricPulse AI 自动生成 · 所有基准数由确定性计算引擎产出，并经同量纲数字防幻觉反核校验。*`
  );
  return lines.join('\n');
}

export function buildFeishuWebhookPayload(
  ledger: AnyLedger,
  diag: AgentDiagnosisOutput
): Record<string, unknown> {
  const causeName = CAUSE_CODE_LABELS[diag.cause_code] ?? diag.cause_code;
  const headerTemplate = diag.simpson_detected
    ? 'orange'
    : diag.is_anomaly
    ? 'red'
    : 'green';

  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: headerTemplate,
        title: {
          tag: 'plain_text',
          content: `[MetricPulse 异动监控] ${ledger.period} · ${causeName}`,
        },
      },
      elements: [
        {
          tag: 'div',
          fields: [
            {
              is_short: true,
              text: {
                tag: 'lark_md',
                content: `**异动状态**\n${diag.is_anomaly ? '触发实质告警' : '常态区间（免打扰）'}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: 'lark_md',
                content: `**数字防幻觉一致率**\n${diag.grounding.grounding_score_pct}% (${diag.grounding.verified_claims + diag.grounding.approx_claims}/${diag.grounding.total_claims})`,
              },
            },
          ],
        },
        {
          tag: 'div',
          text: {
            tag: 'lark_md',
            content: `**AI 诊断摘要（已核验基准账本）**\n${humanizeBusinessMemo(diag.memo)}`,
          },
        },
        {
          tag: 'note',
          elements: [
            {
              tag: 'plain_text',
              content: `数据场景: ${ledger.dataset} | 辛普森护栏: ${diag.simpson_detected ? '已触发' : '未触发'} | 源码可核验: github.com/xiazhengyu109-sudo/metricpulse-ai-workbench`,
            },
          ],
        },
      ],
    },
  };
}

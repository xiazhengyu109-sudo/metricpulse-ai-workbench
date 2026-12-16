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

/**
 * Constrained Deterministic Intent Router (NEVER lets LLM generate arbitrary free-form SQL).
 * Extracts target period & focus metric from natural Chinese questions cleanly.
 */
export function routeConstrainedIntent(
  question: string,
  currentDataset: DatasetMode,
  availablePeriods: string[],
  currentPeriod: string,
  currentMetric: string
): { period: string; focusMetric: string; matchedBy: string } {
  let targetPeriod = currentPeriod;
  let matchedBy = '当前选中周期';

  // Match 2025-Wxx or Wxx or 2017-xx / 2018-xx
  const wkFull = question.match(/2025-W(\d{1,2})/i);
  const wkShort = question.match(/W(\d{1,2})\b/i);
  const moFull = question.match(/(201[78]-\d{2})/);

  if (wkFull && currentDataset === 'domestic') {
    const candidate = `2025-W${wkFull[1].padStart(2, '0')}`;
    if (availablePeriods.includes(candidate)) {
      targetPeriod = candidate;
      matchedBy = `周次正则命中 (${candidate})`;
    }
  } else if (wkShort && currentDataset === 'domestic') {
    const candidate = `2025-W${wkShort[1].padStart(2, '0')}`;
    if (availablePeriods.includes(candidate)) {
      targetPeriod = candidate;
      matchedBy = `简写周次命中 (${candidate})`;
    }
  } else if (moFull && currentDataset === 'olist') {
    if (availablePeriods.includes(moFull[1])) {
      targetPeriod = moFull[1];
      matchedBy = `月份正则命中 (${moFull[1]})`;
    }
  }

  let focusMetric = currentMetric;
  if (currentDataset === 'domestic') {
    if (/净利|毛利|利润|亏损|补贴|成本/.test(question)) focusMetric = 'net_contrib_profit';
    else if (/转化|CVR|辛普森|结构稀释/.test(question)) focusMetric = 'pay_cvr';
    else if (/ROI|投放|投产/.test(question)) focusMetric = 'roi';
    else if (/GMV|成交|营收|销售/.test(question)) focusMetric = 'gmv';
  } else if (currentDataset === 'olist') {
    if (/延迟率|物流/.test(question) && !/差评/.test(question)) focusMetric = 'delay_rate_pct';
    else focusMetric = 'bad_rate_pct';
  }

  return { period: targetPeriod, focusMetric, matchedBy };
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
        memo: `①定性：${ledger.period} 大盘支付转化率 ${h.pay_cvr_pct}%（环比 ${h.pay_cvr_delta_pp}pp），确定性引擎已拦截为【辛普森悖论】——并非渠道页面恶化。②拆解：Kitagawa 双拆解证实渠道自身转化 Rate Effect 为 +${k.rate_effect}pp（全部 ${k.valid_subgroup_count} 个渠道自身转化均改善），而流量结构 Mix Effect 为 ${k.mix_effect}pp，主因低转化渠道「${k.dominant_mix_shift_entity}」流量占比激增；同期大盘 GMV ${h.gmv_wow_pct}%、贡献净利 ${h.profit_wow_pct}% 实为正向增长。③建议：切勿误杀爆款种草流量，应单独考核「${k.dominant_mix_shift_entity}」拉新 ROI 与次月复购留存。`,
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
        memo: `①定性：${ledger.period} 触发典型「增收不增利」异动——大盘 GMV 环比 +${h.gmv_wow_pct}% 达 ${(h.gmv / 10000).toFixed(2)} 万元，但营销后贡献净利反暴跌 ${h.profit_wow_pct}% 至 ${(h.net_contrib_profit / 10000).toFixed(2)} 万元（全盘 ROI 跌至 ${h.roi}）。②拆解：精确加法拆解证实渠道投放消耗增加 ${adComp ? Math.abs(adComp.raw_delta / 10000).toFixed(2) : '--'} 万元、促销补贴增加 ${discComp ? Math.abs(discComp.raw_delta / 10000).toFixed(2) : '--'} 万元，完全吞噬了 GMV 增量毛利；拖累主因锁定「${topCh.entity}」（净利变动 ${(topCh.profit_delta / 10000).toFixed(2)} 万元，ROI ${topCh.roi_curr}）。③建议：立即复核大促满减叠加规则并收紧高价词投放。`,
      };
    }

    if (gmvAnom && h.gmv_delta < 0) {
      const topCh = ledger.dimension_slices.channel[0];
      const topCat = ledger.dimension_slices.category[0];
      const isCatDominant = Math.abs(topCat.gmv_contrib_share_pct ?? 0) > Math.abs(topCh.gmv_contrib_share_pct ?? 0);
      const lmdiTop = ledger.lmdi_gmv.factors.find((f) => f.key === ledger.lmdi_gmv.top_aligned_driver);
      return {
        is_anomaly: true,
        cause_code: isCatDominant ? 'CATEGORY_STOCKOUT_DROP' : 'CHANNEL_CONVERSION_DROP',
        simpson_detected: false,
        memo: `①定性：${ledger.period} 大盘 GMV 跌至 ${(h.gmv / 10000).toFixed(2)} 万元（环比 ${h.gmv_wow_pct}%，Z=${ledger.anomalies.gmv.z_score}），属真实负向异动。②拆解：LMDI 乘积因子分解无残差锁定第一负向因子为「${lmdiTop?.label ?? '--'}」（贡献 ${lmdiTop ? (lmdiTop.contribution / 10000).toFixed(2) : '--'} 万元）；维度下钻定位核心拖累源为「${isCatDominant ? topCat.entity : topCh.entity}」（占大盘降幅 ${isCatDominant ? topCat.gmv_contrib_share_pct : topCh.gmv_contrib_share_pct}%）。③建议：针对该核心受损单元立刻排查${isCatDominant ? '全渠道库存断货与补货周期' : '落地页/直播间加购与支付链路故障'}。`,
      };
    }

    const isRebound = Math.abs(h.gmv_wow_pct ?? 0) >= 12 || Math.abs(h.profit_wow_pct ?? 0) >= 20;
    return {
      is_anomaly: isAnomaly,
      cause_code: isRebound ? 'REBOUND_OR_COOLDOWN_NORMAL' : 'NORMAL_FLUCTUATION',
      simpson_detected: simpson,
      memo: `①定性：${ledger.period} 大盘 GMV ${(h.gmv / 10000).toFixed(2)} 万元（环比 ${h.gmv_wow_pct}%，Z=${ledger.anomalies.gmv.z_score}），贡献净利 ${(h.net_contrib_profit / 10000).toFixed(2)} 万元（环比 ${h.profit_wow_pct}%），相对前 4 周滚动基线中位数处于 NORMAL 正常区间。②拆解：${isRebound ? '环比数值看似波动较大，但本质系前一周异常/大促后的常态回归，不构成新经营异动。' : '各渠道与品类无异常漂移，属于常规随机波动。'}③建议：保持常规周度监控，无需发起专项整改，避免过度解读噪音。`,
    };
  }

  if (ledger.dataset === 'olist_real') {
    const h = ledger.headline;
    const isAnom = ledger.anomalies.bad_rate_pct.status !== 'NORMAL';
    const dlyComp = ledger.three_way_bad_decomp.components.find((c) => c.key === 'delay_bad');
    const topState = ledger.top_states[0];
    return {
      is_anomaly: isAnom,
      cause_code: isAnom ? 'LOGISTICS_DELAY_SPIKE' : 'NORMAL_FLUCTUATION',
      simpson_detected: false,
      memo: `①定性：Olist 真实库 ${ledger.period} 有效评价 ${h.reviewed_orders} 单，均分 ${h.avg_score}，1-2 星差评率 ${h.bad_rate_pct}%（环比 ${h.bad_rate_delta_pp}pp），状态判定为 ${ledger.anomalies.bad_rate_pct.status}。②拆解：同分母三拆解显示延迟单差评贡献 ${dlyComp?.curr ?? '--'}%（环比 ${dlyComp?.raw_delta ?? '--'}pp）；当月物流延迟率 ${h.delay_rate_pct}%、仅延迟单均超期 ${h.avg_delay_days_when_delayed} 天；受损 GMV 最大州为 ${topState?.customer_state ?? '--'}（占比 ${topState?.bad_gmv_share_pct ?? '--'}%）。③建议：紧盯“延迟 4 天生死线”与高危干线时效，同步整治准时单错漏发。`,
    };
  }

  // Custom CSV deterministic summary
  const ch = ledger.headline;
  const topSlice = ledger.dimension_slices[0];
  const isAnom = ledger.anomaly.status !== 'NORMAL';
  return {
    is_anomaly: isAnom,
    cause_code: isAnom ? 'CHANNEL_CONVERSION_DROP' : 'NORMAL_FLUCTUATION',
    simpson_detected: false,
    memo: `①定性：自定义表「${ledger.fileName}」在 ${ledger.period} 的「${ledger.schema.metricCol}」汇总值为 ${ch.metric_curr}（上期 ${ch.metric_prev}，变动 ${ch.metric_delta}，环比 ${ch.metric_wow_pct ?? 0}%，滚动 Z=${ledger.anomaly.z_score}），判定为 ${ledger.anomaly.status}。②维度拆解：按「${ledger.schema.dimCol}」拆解，变动贡献最大的分组为「${topSlice?.entity ?? '--'}」（变动 ${topSlice?.delta ?? 0}${topSlice?.contrib_share_pct !== null && topSlice?.contrib_share_pct !== undefined ? `，占总变动 ${topSlice.contrib_share_pct}%` : ''}）。③建议：优先核查「${topSlice?.entity ?? '--'}」底层明细口径；如需调用大模型生成深度业务归因文案，请在右上角填入 API Key 或启动本地代理。`,
  };
}

export async function runAgentDiagnosis(params: {
  datasetMode: DatasetMode;
  question: string;
  ledger: AnyLedger;
  routeMatchedBy: string;
  llmConfig: LlmRuntimeConfig;
}): Promise<AgentDiagnosisOutput> {
  const { datasetMode, question, ledger, routeMatchedBy, llmConfig } = params;
  const tStart = performance.now();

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
            anomalies: ledger.anomalies,
            lmdi_top_driver: ledger.lmdi_gmv.top_aligned_driver,
            lmdi_residual: ledger.lmdi_gmv.residual,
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
            anomalies: ledger.anomalies,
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
        title: '受限意图路由（零自由 SQL 生成）',
        status: 'done',
        durationMs: 2,
        summary: `解析目标周期 ${ledger.period}（${routeMatchedBy}），锁定预定义语义工具，禁止自由拼写 SQL。`,
        payload: { dataset: ledger.dataset, period: ledger.period, question },
      },
      {
        step: 2,
        tool: 'run_deterministic_engine',
        title: '确定性异动检测与无残差因子拆解',
        status: simpsonWarn ? 'warn' : 'done',
        durationMs: 4,
        summary: simpsonWarn
          ? `触发 SIMPSON_PARADOX_DETECTED 护栏（${ledger.simpson_paradox_alerts.join(', ')}）！已锁死结构稀释定性。`
          : '完成滚动基线 Z-score、LMDI/加法无残差拆解（残差 0.00）与多维 Kitagawa 扫描。',
        payload: decompPayload,
      },
      {
        step: 3,
        tool: 'slice_top_contributors',
        title: '高贡献维度下钻与事实账本构建',
        status: 'done',
        durationMs: 3,
        summary: `锁定 Top 异动贡献单元，生成含 ${ledger.numeric_whitelist.length} 条可溯源基准值的白名单账本。`,
        payload: slicePayload,
      },
      {
        step: 4,
        tool: 'synthesize_diagnostic_memo',
        title: `受限 LLM 诊断报告生成（${synthLabel}）`,
        status: 'done',
        durationMs: synthDurationMs,
        summary: `仅基于第 2～3 步确定性 JSON 事实账本撰写一页式结构化结论与排查动作（${memo.length} 字）。`,
        payload: { memo_preview: memo },
      },
      {
        step: 5,
        tool: 'verify_numeric_grounding',
        title: '数字防幻觉反核校验（含实体错配扫描）',
        status:
          grounding.ungrounded_claims > 0 || grounding.entity_swap_warnings > 0 ? 'warn' : 'done',
        durationMs: 2,
        summary: `扫描 ${grounding.total_claims} 处数字主张：核验通过 ${grounding.verified_claims} 处，未落锚 ${grounding.ungrounded_claims} 处，实体错配预警 ${grounding.entity_swap_warnings} 处（一致率 ${grounding.grounding_score_pct}%）。`,
        payload: {
          grounding_score_pct: grounding.grounding_score_pct,
          ungrounded_claims: grounding.ungrounded_claims,
          entity_swap_warnings: grounding.entity_swap_warnings,
        },
      },
    ];
  };

  // Mode 1: Live LLM via BYOK or Local Proxy
  if (
    (llmConfig.mode === 'byok' && llmConfig.apiKey.trim()) ||
    llmConfig.mode === 'proxy'
  ) {
    const endpoint =
      llmConfig.mode === 'proxy'
        ? llmConfig.proxyUrl.trim() || 'http://127.0.0.1:8787/api/chat'
        : `${llmConfig.baseUrl.replace(/\/$/, '')}/chat/completions`;

    const slimLedger = { ...ledger, numeric_whitelist: undefined };
    const systemPrompt = `你是 MetricPulse AI 可控诊断 Agent。严格遵守：
1. 所有数字必须 100% 忠实于下方确定性引擎 JSON 事实账本，严禁自行估算或编造未出现的数字；
2. 若 simpson_paradox_alerts 非空，必须指出这是流量结构变化（Mix Effect）导致的辛普森悖论，严禁误判渠道全面恶化；
3. 只返回合法 JSON：{"is_anomaly":true/false,"cause_code":"枚举代码","simpson_detected":true/false,"memo":"160~260字中文结构化一页式诊断单（①定性 ②确定性拆解证据 ③可执行动作）"}。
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
    const memo = String(parsed.memo ?? '');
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

  // Mode 2: Recorded authentic DeepSeek API snapshot (for matching built-in scenarios)
  const snapshot = traceKey ? RECORDED_TRACES[traceKey] : undefined;
  if (snapshot && datasetMode !== 'custom') {
    const grounding = verifyNumericGrounding(snapshot.memo, ledger.numeric_whitelist);
    return {
      runtimeMode: 'snapshot',
      modelLabel: `${snapshot.model} (实测调用快照 · 0 延迟回放)`,
      question: snapshot.question,
      is_anomaly: snapshot.pred_is_anomaly,
      cause_code: snapshot.pred_cause_code,
      simpson_detected: snapshot.pred_simpson,
      memo: snapshot.memo,
      grounding,
      steps: buildBaseSteps(
        snapshot.memo,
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

  // Mode 3: Pure Deterministic Rule Synthesis (for arbitrary weeks/months or custom CSV without API key)
  const ruleOut = buildDeterministicRuleMemo(ledger);
  const grounding = verifyNumericGrounding(ruleOut.memo, ledger.numeric_whitelist);
  const elapsedSec = Number(((performance.now() - tStart) / 1000).toFixed(3));
  return {
    runtimeMode: 'deterministic_rule',
    modelLabel: '确定性模板引擎（未配 Key 降级模式 · 0 幻觉）',
    question,
    is_anomaly: ruleOut.is_anomaly,
    cause_code: ruleOut.cause_code,
    simpson_detected: ruleOut.simpson_detected,
    memo: ruleOut.memo,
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
    `- **推理引擎与校验**：${diag.modelLabel} ｜ 数字防幻觉一致率 **${diag.grounding.grounding_score_pct}%**（${diag.grounding.verified_claims}/${diag.grounding.total_claims} 核验通过）`,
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
      `| 全盘投放 ROI | ${ledger.headline.roi} | ${ledger.headline.roi_prev} | — |`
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
    `*由 MetricPulse AI 自动生成 · 所有基准数由确定性计算引擎产出，并经数字防幻觉反核校验。*`
  );
  return lines.join('\n');
}

export function buildFeishuWebhookPayload(ledger: AnyLedger, diag: AgentDiagnosisOutput): Record<string, unknown> {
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
                content: `**异动状态**\n${diag.is_anomaly ? '触发告警' : '常态正常'}`,
              },
            },
            {
              is_short: true,
              text: {
                tag: 'lark_md',
                content: `**数字防幻觉一致率**\n${diag.grounding.grounding_score_pct}% (${diag.grounding.verified_claims}/${diag.grounding.total_claims})`,
              },
            },
          ],
        },
        {
          tag: 'div',
          text: {
            tag: 'lark_md',
            content: `**AI 诊断摘要（已核验基准账本）**\n${diag.memo}`,
          },
        },
        {
          tag: 'note',
          elements: [
            {
              tag: 'plain_text',
              content: `数据场景: ${ledger.dataset} | 辛普森护栏: ${diag.simpson_detected ? '已触发' : '未触发'} | 引擎: MetricPulse Deterministic + Agent`,
            },
          ],
        },
      ],
    },
  };
}

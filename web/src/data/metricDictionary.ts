export interface MetricSpec {
  key: string;
  dataset: 'domestic' | 'olist' | 'custom';
  name: string;
  unit: string;
  category: string;
  formula: string;
  denominatorRule: string;
  decompMethod: string;
  sqlTemplate: string;
  caveat: string;
}

export const METRIC_DICTIONARY: MetricSpec[] = [
  {
    key: 'gmv',
    dataset: 'domestic',
    name: '成交额 (GMV)',
    unit: '元 (CNY)',
    category: '规模与转化漏斗',
    formula: 'GMV = 曝光量 × 点击率(CTR) × 加购率 × 加购支付率 × 客单价(AOV)',
    denominatorRule: '按自然周聚合全部渠道有效支付订单金额（未扣退款与补贴）',
    decompMethod: 'LMDI 无残差乘积因子分解（总变动 === 5 因子贡献之和，误差 0.00）',
    sqlTemplate: `SELECT week, SUM(gmv) AS gmv,\n       SUM(clicks)*1.0/NULLIF(SUM(impressions),0) AS ctr,\n       SUM(orders)*1.0/NULLIF(SUM(clicks),0) AS pay_cvr\nFROM dw_domestic_weekly\nGROUP BY week;`,
    caveat: '大促期间 GMV 高涨可能掩盖补贴与投放亏损（如 W16），必须与「营销后贡献净利」联动审查。',
  },
  {
    key: 'net_contrib_profit',
    dataset: 'domestic',
    name: '营销后贡献净利',
    unit: '元 (CNY)',
    category: '盈利与成本结构',
    formula: '贡献净利 = GMV - 货品成本(COGS) - 退款损失 - 促销满减补贴 - 渠道投放消耗',
    denominatorRule: '严格按同周归属口径核算，不含固定人力与仓储租金（边际贡献口径）',
    decompMethod: '精确加法拆解（支持负值，规避 LMDI 对数函数不能处理负数的数学限制）',
    sqlTemplate: `SELECT week,\n       SUM(gmv - cogs - refund_gmv - discount - ad_spend) AS net_contrib_profit\nFROM dw_domestic_weekly\nGROUP BY week;`,
    caveat: '净利可能跌破零点，严禁强套 LMDI 对数拆解；须按同向拉动项区分“拉涨项”与“拖累项”。',
  },
  {
    key: 'pay_cvr',
    dataset: 'domestic',
    name: '点击→支付转化率 (CVR)',
    unit: '% (变动单位 pp)',
    category: '转化效率',
    formula: '支付 CVR = SUM(支付订单数) / SUM(点击数) × 100%',
    denominatorRule: '先加总分子分母再相除（加权口径），严禁对各渠道 CVR 直接求简单平均',
    decompMethod: 'Kitagawa 比率/结构双拆解（Rate Effect + Mix Effect === ΔCVR）+ 辛普森悖论拦截',
    sqlTemplate: `SELECT week, channel,\n       CAST(100.0 * SUM(orders) / NULLIF(SUM(clicks), 0) AS DECIMAL(10,2)) AS pay_cvr_pct\nFROM dw_domestic_weekly\nGROUP BY week, channel;`,
    caveat: '当低转化渠道（如小红书种草）突然爆量时，整体 CVR 会出现假性暴跌（辛普森悖论，见 W23），必须拆 Rate vs Mix 核查。',
  },
  {
    key: 'roi',
    dataset: 'domestic',
    name: '渠道投放 ROI',
    unit: '倍',
    category: '投放效率',
    formula: '投放 ROI = SUM(GMV) / SUM(渠道投放消耗)',
    denominatorRule: '全渠道口径含自然流量摊薄；分渠道口径独立评估各平台投产比',
    decompMethod: '渠道下钻对比 + 与促销满减补贴同步联动',
    sqlTemplate: `SELECT week, channel,\n       CAST(SUM(gmv) / NULLIF(SUM(ad_spend), 0) AS DECIMAL(10,2)) AS channel_roi\nFROM dw_domestic_weekly\nGROUP BY week, channel;`,
    caveat: '高 ROI 并不自动等于赚钱，还需核对毛利率与满减补贴率（盈亏平衡 ROI ≈ 1 / (毛利率 - 补贴率)）。',
  },
  {
    key: 'bad_rate_pct',
    dataset: 'olist',
    name: '1-2 星差评率（Olist 真实库）',
    unit: '% (变动单位 pp)',
    category: '履约与用户体验',
    formula: '1-2 星差评率 = 1-2 星评价单数 / 有效评价订单总数 × 100%',
    denominatorRule: '以 1 行 = 1 笔 order_id 主宽表为底座，同单重复评价保留最新 1 条，与 SSMS 0.00 误差',
    decompMethod: '同分母三拆解（延迟单差评贡献 + 准时单差评贡献 + 未妥投单差评贡献 === 总差评率）',
    sqlTemplate: `SELECT order_month,\n       CAST(100.0 * SUM(CASE WHEN is_bad_review=1 THEN 1 ELSE 0 END)\n            / NULLIF(COUNT(review_score),0) AS DECIMAL(10,2)) AS total_bad_pct\nFROM dw.order_experience_master\nWHERE is_full_month_window = 1\nGROUP BY order_month;`,
    caveat: '连续多月危机（2017-11~2018-03）会导致短期滚动中位数基线被拉高（Baseline Poisoning），生产监控需搭配静态红线阈值。',
  },
  {
    key: 'delay_rate_pct',
    dataset: 'olist',
    name: '妥投自然日延迟率（Olist 真实库）',
    unit: '% (变动单位 pp)',
    category: '物流履约监控',
    formula: '延迟率 = 妥投延迟单数 / 已妥投且有送达日订单总数 × 100%',
    denominatorRule: '仅针对已妥投订单计算，排除未妥投/取消单（避免分母口径污染）',
    decompMethod: '「延迟率（量）× 延迟单均超期天数（烈度）」双因子联看（破案 2018-08 反转）',
    sqlTemplate: `SELECT order_month,\n       CAST(100.0 * SUM(CASE WHEN is_delayed=1 THEN 1 ELSE 0 END)\n            / NULLIF(COUNT(is_delayed),0) AS DECIMAL(10,2)) AS delay_rate_pct,\n       CAST(AVG(CASE WHEN is_delayed=1 THEN CAST(delay_days AS DECIMAL(10,2)) END) AS DECIMAL(10,2)) AS avg_delay_days\nFROM dw.order_experience_master\nWHERE is_full_month_window = 1\nGROUP BY order_month;`,
    caveat: '2018-08 延迟率反弹至 6.19% 但差评未恶化（10.93%），因超期烈度腰斩至 4.42 天，须同时盯延迟天数。',
  },
  {
    key: 'avg_score',
    dataset: 'olist',
    name: '平台平均体验分（满分 5.0）',
    unit: '分',
    category: '北极星体验指标',
    formula: '平均体验分 = SUM(review_score) / COUNT(review_score)',
    denominatorRule: '在分析 Cube 中分别保存 score_sum 与 reviewed_orders 保证任意切片精确加权',
    decompMethod: '月度趋势 + 州/品类下钻（排除无明细 unknown 桶避免压扁真实品类分布）',
    sqlTemplate: `SELECT order_month,\n       CAST(AVG(CAST(review_score AS DECIMAL(10,4))) AS DECIMAL(10,2)) AS avg_score\nFROM dw.order_experience_master\nWHERE is_full_month_window = 1\nGROUP BY order_month;`,
    caveat: '全盘均分易受高占比 5 星好评钝化，日常告警必须同步追踪 1-2 星差评率与受损 GMV。',
  },
];

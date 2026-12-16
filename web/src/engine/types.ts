export type DatasetMode = 'domestic' | 'olist' | 'custom';

export interface DomesticRow {
  week: string;
  week_start: string;
  channel: string;
  category: string;
  user_tier: string;
  impressions: number;
  clicks: number;
  carts: number;
  orders: number;
  gmv: number;
  cogs: number;
  discount: number;
  refund_gmv: number;
  ad_spend: number;
  net_gmv: number;
  gross_profit: number;
  net_contrib_profit: number;
}

export interface OlistMonthlyRow {
  order_month: string;
  total_orders: number;
  reviewed_orders: number;
  score_sum: number;
  bad_orders: number;
  delivered_orders: number;
  delayed_orders: number;
  ontime_orders: number;
  undelivered_orders: number;
  delay_bad_orders: number;
  ontime_bad_orders: number;
  undelivered_bad_orders: number;
  ontime_reviewed_orders: number;
  delay_days_sum: number;
  product_gmv: number;
  bad_gmv: number;
}

export interface OlistStateRow {
  order_month: string;
  customer_state: string;
  reviewed_orders: number;
  score_sum: number;
  bad_orders: number;
  delivered_orders: number;
  delayed_orders: number;
  delay_bad_orders: number;
  ontime_bad_orders: number;
  bad_gmv: number;
  product_gmv: number;
}

export interface OlistCategoryRow {
  order_month: string;
  primary_category_en: string;
  reviewed_orders: number;
  bad_orders: number;
  ontime_reviewed_orders: number;
  ontime_bad_orders: number;
  bad_gmv: number;
}

export interface OlistAiTagRow {
  order_month: string;
  ai_primary_tag_cn: string;
  ai_owner: string;
  bad_orders: number;
  bad_gmv: number;
}

export interface OlistCompactBundle {
  monthly: OlistMonthlyRow[];
  by_state: OlistStateRow[];
  by_category: OlistCategoryRow[];
  by_ai_tag: OlistAiTagRow[];
}

export type AnomalyStatus = 'NORMAL' | 'ANOMALY_HIGH' | 'ANOMALY_LOW';

export type AnomalyTriggerReason = 'NONE' | 'Z_SCORE' | 'STATIC_REDLINE' | 'BOTH';

export interface AnomalyPoint {
  period: string;
  value: number;
  prev_value: number | null;
  delta: number | null;
  rel_delta_pct: number | null;
  baseline_median: number;
  z_score: number;
  status: AnomalyStatus;
  trigger_reason: AnomalyTriggerReason;
}

export interface LmdiFactorItem {
  key: string;
  label: string;
  prev: number;
  curr: number;
  pct_change: number;
  contribution: number;
  share_of_delta_pct: number;
}

export interface LmdiResult {
  method: 'LMDI';
  valid: boolean;
  reason?: string;
  total_prev: number;
  total_curr: number;
  total_delta: number;
  total_pct_change?: number;
  factors: LmdiFactorItem[];
  top_driver: string | null;
  top_aligned_driver: string | null;
  residual: number | null;
}

export interface AdditiveComponentItem {
  key: string;
  label: string;
  sign: 1 | -1;
  prev: number;
  curr: number;
  raw_delta: number;
  pct_change: number | null;
  contribution: number;
  share_of_delta_pct: number;
}

export interface AdditiveResult {
  method: 'ADDITIVE';
  valid: boolean;
  total_prev: number;
  total_curr: number;
  total_delta: number;
  total_pct_change: number | null;
  components: AdditiveComponentItem[];
  top_driver: string | null;
  top_aligned_driver: string | null;
  residual: number;
}

export interface KitagawaGroupItem {
  entity: string;
  weight_prev_pct: number;
  weight_curr_pct: number;
  weight_delta_pp: number;
  rate_prev: number;
  rate_curr: number;
  rate_delta: number;
  rate_effect: number;
  mix_effect: number;
  total_effect: number;
}

export interface KitagawaResult {
  dimension: string;
  valid: boolean;
  reason?: string;
  total_prev: number;
  total_curr: number;
  total_delta: number;
  rate_effect: number;
  mix_effect: number;
  residual: number;
  simpson_paradox: boolean;
  opposite_subgroup_count: number;
  valid_subgroup_count: number;
  dominant_mix_shift_entity: string | null;
  groups: KitagawaGroupItem[];
}

export interface DomesticDimSlice {
  entity: string;
  gmv_prev: number;
  gmv_curr: number;
  gmv_delta: number;
  gmv_pct_change: number;
  gmv_contrib_share_pct: number | null;
  profit_prev: number;
  profit_curr: number;
  profit_delta: number;
  profit_contrib_share_pct: number | null;
  cvr_prev_pct: number;
  cvr_curr_pct: number;
  cvr_delta_pp: number;
  roi_prev: number;
  roi_curr: number;
  discount_delta: number;
  ad_spend_delta: number;
}

export type WhitelistValueKind = 'pct' | 'amount' | 'count' | 'ratio';

export interface WhitelistEntry {
  value: number;
  entity: string | null;
  path: string;
  unit_hint: 'raw' | 'wan';
  value_kind: WhitelistValueKind;
}

export type ClaimStatus = 'VERIFIED' | 'APPROX_OK' | 'UNGROUNDED' | 'ENTITY_SWAP_WARN';

export interface GroundingClaim {
  raw: string;
  value: number;
  unit: string;
  status: ClaimStatus;
  matched_path: string | null;
  context: string;
  note: string;
}

export interface GroundingResult {
  total_claims: number;
  verified_claims: number;
  approx_claims: number;
  ungrounded_claims: number;
  entity_swap_warnings: number;
  grounding_score_pct: number;
  claims: GroundingClaim[];
}

export interface DomesticFactLedger {
  dataset: 'domestic_sandbox';
  period: string;
  prev_period: string;
  focus_metric: string;
  headline: {
    gmv: number;
    gmv_prev: number;
    gmv_delta: number;
    gmv_wow_pct: number | null;
    net_contrib_profit: number;
    profit_prev: number;
    profit_delta: number;
    profit_wow_pct: number | null;
    pay_cvr_pct: number;
    pay_cvr_prev_pct: number;
    pay_cvr_delta_pp: number;
    roi: number;
    roi_prev: number;
    aov: number;
    aov_prev: number;
    aov_wow_pct: number | null;
    gross_margin_pct: number;
    orders: number;
    orders_prev: number;
    clicks: number;
    impressions: number;
    ad_spend: number;
    ad_spend_prev: number;
    discount: number;
    discount_prev: number;
  };
  anomalies: {
    gmv: AnomalyPoint;
    net_contrib_profit: AnomalyPoint;
    pay_cvr: AnomalyPoint;
    roi: AnomalyPoint;
  };
  lmdi_gmv: LmdiResult;
  lmdi_gmv_stratified: LmdiResult;
  additive_profit: AdditiveResult;
  kitagawa_cvr: Record<'channel' | 'category' | 'user_tier', KitagawaResult>;
  simpson_paradox_alerts: string[];
  dimension_slices: Record<'channel' | 'category' | 'user_tier', DomesticDimSlice[]>;
  numeric_whitelist: WhitelistEntry[];
}

export interface OlistFactLedger {
  dataset: 'olist_real';
  period: string;
  prev_period: string;
  headline: {
    reviewed_orders: number;
    avg_score: number;
    avg_score_prev: number;
    bad_rate_pct: number;
    bad_rate_prev_pct: number;
    bad_rate_delta_pp: number;
    delay_rate_pct: number;
    delay_rate_prev_pct: number;
    avg_delay_days_when_delayed: number;
    avg_delay_days_prev: number;
    ontime_bad_internal_pct: number;
    product_gmv: number;
    bad_gmv: number;
  };
  anomalies: {
    bad_rate_pct: AnomalyPoint;
    delay_rate_pct: AnomalyPoint;
  };
  three_way_bad_decomp: AdditiveResult;
  top_states: Array<{
    customer_state: string;
    reviewed_orders: number;
    bad_orders: number;
    delayed_orders: number;
    delivered_orders: number;
    bad_gmv: number;
    bad_rate_pct: number;
    delay_rate_pct: number;
    bad_gmv_share_pct: number;
  }>;
  top_categories: Array<{
    primary_category_en: string;
    reviewed_orders: number;
    bad_orders: number;
    ontime_reviewed_orders: number;
    ontime_bad_orders: number;
    bad_gmv: number;
    bad_rate_pct: number;
    ontime_bad_pct: number;
  }>;
  ai_tags: Array<{
    ai_primary_tag_cn: string;
    ai_owner: string;
    bad_orders: number;
    bad_gmv: number;
  }>;
  numeric_whitelist: WhitelistEntry[];
}

export interface CustomCsvSchema {
  dateCol: string;
  metricCol: string;
  dimCol: string;
}

export interface CustomFactLedger {
  dataset: 'custom_csv';
  fileName: string;
  period: string;
  prev_period: string;
  schema: CustomCsvSchema;
  headline: {
    metric_curr: number;
    metric_prev: number;
    metric_delta: number;
    metric_wow_pct: number | null;
    row_count_curr: number;
  };
  anomaly: AnomalyPoint;
  dimension_slices: Array<{
    entity: string;
    prev: number;
    curr: number;
    delta: number;
    pct_change: number | null;
    contrib_share_pct: number | null;
  }>;
  numeric_whitelist: WhitelistEntry[];
}

export interface TraceStep {
  step: number;
  tool: string;
  title: string;
  status: 'done' | 'warn';
  durationMs: number;
  summary: string;
  payload: unknown;
}

export interface AgentDiagnosisOutput {
  runtimeMode: 'snapshot' | 'live_byok' | 'live_proxy' | 'deterministic_rule' | 'rejected';
  modelLabel: string;
  question: string;
  is_anomaly: boolean;
  cause_code: string;
  simpson_detected: boolean;
  memo: string;
  modeNotice?: string;
  grounding: GroundingResult;
  steps: TraceStep[];
  latency_sec: number;
  tokens?: number;
  est_cost_rmb?: number;
  recorded_at?: string;
}

export interface LlmRuntimeConfig {
  mode: 'snapshot' | 'byok' | 'proxy';
  apiKey: string;
  baseUrl: string;
  model: string;
  proxyUrl: string;
}

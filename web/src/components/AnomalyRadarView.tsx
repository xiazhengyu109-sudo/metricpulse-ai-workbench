import { useMemo } from 'react';
import { BookOpen, SlidersHorizontal, Upload, FileSpreadsheet, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type {
  AnomalyPoint,
  CustomCsvSchema,
  CustomFactLedger,
  DatasetMode,
  DomesticFactLedger,
  OlistFactLedger,
} from '../engine/types';
import { EChartBox } from './EChartBox';

interface AnomalyRadarViewProps {
  datasetMode: DatasetMode;
  periods: string[];
  selectedPeriod: string;
  onSelectPeriod: (p: string) => void;
  focusMetric: string;
  onSelectMetric: (m: string) => void;
  zThreshold: number;
  onChangeZ: (z: number) => void;
  anomalyPoints: AnomalyPoint[];
  ledger: DomesticFactLedger | OlistFactLedger | CustomFactLedger;
  onOpenMetricDoc: (metricKey: string) => void;
  // Custom CSV props
  customHeaders: string[];
  customNumericCols: string[];
  customSchema: CustomCsvSchema;
  onChangeCustomSchema: (s: CustomCsvSchema) => void;
  onUploadCsvFile: (file: File) => void;
  onLoadSampleCsv: () => void;
}

const DOMESTIC_METRICS = [
  { key: 'gmv', label: '成交额 GMV (元)', unit: '元' },
  { key: 'net_contrib_profit', label: '营销后贡献净利 (元)', unit: '元' },
  { key: 'pay_cvr', label: '点击→支付转化率 (%)', unit: '%' },
  { key: 'roi', label: '全盘投放 ROI (倍)', unit: '倍' },
];

const OLIST_METRICS = [
  { key: 'bad_rate_pct', label: '1-2 星差评率 (%)', unit: '%' },
  { key: 'delay_rate_pct', label: '妥投自然日延迟率 (%)', unit: '%' },
  { key: 'avg_score', label: '平台平均体验分 (满分5)', unit: '分' },
];

function fmtCurrency(val: number, currency = '¥'): string {
  if (Math.abs(val) >= 10000) {
    return `${currency}${(val / 10000).toFixed(2)}万`;
  }
  return `${currency}${val.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
}

export function AnomalyRadarView({
  datasetMode,
  periods,
  selectedPeriod,
  onSelectPeriod,
  focusMetric,
  onSelectMetric,
  zThreshold,
  onChangeZ,
  anomalyPoints,
  ledger,
  onOpenMetricDoc,
  customHeaders,
  customNumericCols,
  customSchema,
  onChangeCustomSchema,
  onUploadCsvFile,
  onLoadSampleCsv,
}: AnomalyRadarViewProps) {
  const metricOptions =
    datasetMode === 'domestic'
      ? DOMESTIC_METRICS
      : datasetMode === 'olist'
      ? OLIST_METRICS
      : [{ key: customSchema.metricCol, label: `${customSchema.metricCol}（汇总）`, unit: '' }];

  const currentMetricMeta = metricOptions.find((m) => m.key === focusMetric) ?? metricOptions[0];
  const anomalyCount = anomalyPoints.filter((p) => p.status !== 'NORMAL').length;

  const radarOption = useMemo(() => {
    const xData = anomalyPoints.map((p) => p.period);
    const actualData = anomalyPoints.map((p) => Number(p.value.toFixed(2)));
    const baselineData = anomalyPoints.map((p) => Number(p.baseline_median.toFixed(2)));
    const anomalyLowPins = anomalyPoints
      .filter((p) => p.status === 'ANOMALY_LOW')
      .map((p) => [p.period, Number(p.value.toFixed(2))]);
    const anomalyHighPins = anomalyPoints
      .filter((p) => p.status === 'ANOMALY_HIGH')
      .map((p) => [p.period, Number(p.value.toFixed(2))]);

    const isAmount = focusMetric === 'gmv' || focusMetric === 'net_contrib_profit';
    const isPct = focusMetric === 'pay_cvr' || focusMetric === 'bad_rate_pct' || focusMetric === 'delay_rate_pct';

    return {
      animationDuration: 300,
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#141517',
        borderColor: '#141517',
        textStyle: { color: '#FAF9F6', fontSize: 12 },
        formatter: (params: any[]) => {
          const idx = params[0]?.dataIndex ?? 0;
          const pt = anomalyPoints[idx];
          if (!pt) return '';
          const valStr = isAmount
            ? `¥${(pt.value / 10000).toFixed(2)}万`
            : isPct
            ? `${pt.value.toFixed(2)}%`
            : pt.value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
          const baseStr = isAmount
            ? `¥${(pt.baseline_median / 10000).toFixed(2)}万`
            : isPct
            ? `${pt.baseline_median.toFixed(2)}%`
            : pt.baseline_median.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
          const badge =
            pt.status === 'ANOMALY_LOW'
              ? '<span style="color:#f87171;font-weight:600">● 负向异动</span>'
              : pt.status === 'ANOMALY_HIGH'
              ? '<span style="color:#fbbf24;font-weight:600">▲ 正向激增异动</span>'
              : '<span style="color:#34d399">○ 常态区间</span>';
          return [
            `<div style="font-weight:600;margin-bottom:4px">${pt.period} · ${badge}</div>`,
            `<div>当期实际值：<b>${valStr}</b></div>`,
            `<div>前4期滚动基线：${baseStr}</div>`,
            `<div>环比变动：${pt.rel_delta_pct !== null ? `${pt.rel_delta_pct > 0 ? '+' : ''}${pt.rel_delta_pct}%` : '—'} ｜ 鲁棒 Z-score：<b>${pt.z_score}</b></div>`,
            `<div style="color:#9ca3af;margin-top:4px;font-size:11px">点击节点切换至该周期拆解</div>`,
          ].join('');
        },
      },
      legend: {
        top: 0,
        left: 0,
        itemWidth: 14,
        itemHeight: 8,
        textStyle: { color: '#5A606B', fontSize: 12 },
        data: ['实际观测值', '前4期滚动中位数基线', '负向异动点', '正向激增异动点'],
      },
      grid: { left: 62, right: 20, top: 38, bottom: 34 },
      xAxis: {
        type: 'category',
        data: xData,
        axisLine: { lineStyle: { color: '#D6D3CB' } },
        axisLabel: { color: '#5A606B', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECEAE4', type: 'dashed' } },
        axisLabel: {
          color: '#5A606B',
          fontSize: 11,
          formatter: (v: number) =>
            isAmount ? `${(v / 10000).toFixed(0)}万` : isPct ? `${v}%` : `${v}`,
        },
      },
      series: [
        {
          name: '前4期滚动中位数基线',
          type: 'line',
          data: baselineData,
          smooth: false,
          symbol: 'none',
          lineStyle: { color: '#9CA3AF', width: 1.5, type: 'dashed' },
        },
        {
          name: '实际观测值',
          type: 'line',
          data: actualData,
          smooth: false,
          symbol: 'circle',
          symbolSize: (_val: number, params: { name: string }) =>
            params.name === selectedPeriod ? 11 : 6,
          itemStyle: {
            color: (params: { name: string }) =>
              params.name === selectedPeriod ? '#141517' : '#1D4ED8',
            borderColor: '#FFFFFF',
            borderWidth: 2,
          },
          lineStyle: { color: '#1D4ED8', width: 2.2 },
          markLine: {
            silent: true,
            symbol: 'none',
            label: {
              formatter: `当前聚焦: ${selectedPeriod}`,
              color: '#141517',
              fontSize: 11,
              fontWeight: 600,
              backgroundColor: '#FAF9F6',
              padding: [2, 6],
              borderColor: '#D6D3CB',
              borderWidth: 1,
            },
            lineStyle: { color: '#141517', width: 1, type: 'dotted' },
            data: [{ xAxis: selectedPeriod }],
          },
        },
        {
          name: '负向异动点',
          type: 'scatter',
          data: anomalyLowPins,
          symbolSize: 13,
          itemStyle: { color: '#C82333', borderColor: '#FFFFFF', borderWidth: 2 },
          z: 6,
        },
        {
          name: '正向激增异动点',
          type: 'scatter',
          data: anomalyHighPins,
          symbolSize: 13,
          itemStyle: { color: '#B45309', borderColor: '#FFFFFF', borderWidth: 2 },
          z: 6,
        },
      ],
    };
  }, [anomalyPoints, focusMetric, selectedPeriod]);

  return (
    <section className="space-y-4">
      {/* Custom CSV Upload & Column Mapping Strip */}
      {datasetMode === 'custom' && (
        <div className="sheet-card p-4 bg-[#FFFDF9] border-[#D6D3CB]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <FileSpreadsheet className="w-4 h-4 text-[#1D4ED8]" />
              <div>
                <h3 className="text-sm font-semibold text-[#141517]">
                  自定义 CSV 实时分析引擎（本地浏览器解析，数据不上传服务器）
                </h3>
                <p className="text-xs text-[#5A606B]">
                  拖拽或选择任意 UTF-8 CSV，自动推断日期/指标/维度列，实时计算滚动 Z-score 异动与维度贡献。
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onLoadSampleCsv}
                className="px-3 py-1.5 text-xs font-medium border border-[#D6D3CB] rounded bg-white hover:bg-[#F3F1EC] text-[#141517] cursor-pointer"
              >
                载入示例门店周报 CSV
              </button>
              <label className="px-3 py-1.5 text-xs font-medium rounded bg-[#141517] hover:bg-[#2A2D32] text-white flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                上传本地 CSV
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadCsvFile(f);
                  }}
                />
              </label>
            </div>
          </div>

          {customHeaders.length > 0 && (
            <div className="mt-3 pt-3 border-t border-[#ECEAE4] grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="flex flex-col gap-1">
                <span className="text-[#5A606B] font-medium">时间周期列 (Date / Week)</span>
                <select
                  value={customSchema.dateCol}
                  onChange={(e) => onChangeCustomSchema({ ...customSchema, dateCol: e.target.value })}
                  className="px-2.5 py-1.5 rounded border border-[#D6D3CB] bg-white text-[#141517]"
                >
                  {customHeaders.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[#5A606B] font-medium">目标数值指标列 (Metric)</span>
                <select
                  value={customSchema.metricCol}
                  onChange={(e) => onChangeCustomSchema({ ...customSchema, metricCol: e.target.value })}
                  className="px-2.5 py-1.5 rounded border border-[#D6D3CB] bg-white text-[#141517]"
                >
                  {(customNumericCols.length > 0 ? customNumericCols : customHeaders).map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[#5A606B] font-medium">下钻归因维度列 (Dimension)</span>
                <select
                  value={customSchema.dimCol}
                  onChange={(e) => onChangeCustomSchema({ ...customSchema, dimCol: e.target.value })}
                  className="px-2.5 py-1.5 rounded border border-[#D6D3CB] bg-white text-[#141517]"
                >
                  {customHeaders.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
      )}

      {/* 4-Card KPI Strip */}
      {ledger.dataset === 'domestic_sandbox' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              key: 'gmv',
              title: '成交额 (GMV)',
              value: fmtCurrency(ledger.headline.gmv),
              delta: `${(ledger.headline.gmv_wow_pct ?? 0) > 0 ? '+' : ''}${ledger.headline.gmv_wow_pct ?? 0}%`,
              status: ledger.anomalies.gmv.status,
              sub: `上期 ${fmtCurrency(ledger.headline.gmv_prev)} · Z=${ledger.anomalies.gmv.z_score}`,
              isGoodUp: true,
            },
            {
              key: 'net_contrib_profit',
              title: '营销后贡献净利',
              value: fmtCurrency(ledger.headline.net_contrib_profit),
              delta: `${(ledger.headline.profit_wow_pct ?? 0) > 0 ? '+' : ''}${ledger.headline.profit_wow_pct ?? 0}%`,
              status: ledger.anomalies.net_contrib_profit.status,
              sub: `毛利率 ${ledger.headline.gross_margin_pct}% · Z=${ledger.anomalies.net_contrib_profit.z_score}`,
              isGoodUp: true,
            },
            {
              key: 'pay_cvr',
              title: '点击→支付转化率',
              value: `${ledger.headline.pay_cvr_pct.toFixed(2)}%`,
              delta: `${ledger.headline.pay_cvr_delta_pp > 0 ? '+' : ''}${ledger.headline.pay_cvr_delta_pp.toFixed(2)} pp`,
              status: ledger.anomalies.pay_cvr.status,
              sub:
                ledger.simpson_paradox_alerts.length > 0
                  ? '已触发辛普森悖论护栏'
                  : `上期 ${ledger.headline.pay_cvr_prev_pct.toFixed(2)}% · Z=${ledger.anomalies.pay_cvr.z_score}`,
              isGoodUp: true,
            },
            {
              key: 'roi',
              title: '全盘投放 ROI',
              value: `${ledger.headline.roi.toFixed(2)}x`,
              delta: `${(ledger.headline.roi - ledger.headline.roi_prev) >= 0 ? '+' : ''}${(ledger.headline.roi - ledger.headline.roi_prev).toFixed(2)}`,
              status: ledger.anomalies.roi.status,
              sub: `投放消耗 ${fmtCurrency(ledger.headline.ad_spend)} · 补贴 ${fmtCurrency(ledger.headline.discount)}`,
              isGoodUp: true,
            },
          ].map((kpi) => {
            const active = focusMetric === kpi.key;
            const isAlert = kpi.status !== 'NORMAL';
            return (
              <div
                key={kpi.key}
                onClick={() => onSelectMetric(kpi.key)}
                className={`sheet-card p-3.5 transition-colors cursor-pointer ${
                  active ? 'ring-1 ring-[#141517] bg-white' : 'hover:border-[#B9B4A9]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-medium text-[#5A606B]">{kpi.title}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenMetricDoc(kpi.key);
                    }}
                    title="查看口径与 SQL 血缘"
                    className="text-[11px] text-[#1D4ED8] hover:underline flex items-center gap-0.5 cursor-pointer"
                  >
                    <BookOpen className="w-3 h-3" />
                    口径
                  </button>
                </div>
                <div className="mt-1.5 flex items-baseline justify-between gap-2">
                  <span className="text-xl font-bold font-mono-num text-[#141517]">{kpi.value}</span>
                  <span
                    className={`text-xs font-semibold font-mono-num px-1.5 py-0.5 rounded ${
                      kpi.status === 'ANOMALY_LOW'
                        ? 'bg-[#FDF2F2] text-[#C82333]'
                        : kpi.status === 'ANOMALY_HIGH'
                        ? 'bg-[#FEF7EC] text-[#B45309]'
                        : 'bg-[#F3F4F6] text-[#374151]'
                    }`}
                  >
                    {kpi.delta}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px]">
                  <span className={ledger.simpson_paradox_alerts.length > 0 && kpi.key === 'pay_cvr' ? 'text-[#C82333] font-semibold' : 'text-[#6B7280]'}>
                    {kpi.sub}
                  </span>
                  {isAlert && <AlertTriangle className="w-3.5 h-3.5 text-[#C82333] shrink-0" />}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {ledger.dataset === 'olist_real' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              key: 'bad_rate_pct',
              title: '1-2 星差评率',
              value: `${ledger.headline.bad_rate_pct.toFixed(2)}%`,
              delta: `${ledger.headline.bad_rate_delta_pp > 0 ? '+' : ''}${ledger.headline.bad_rate_delta_pp.toFixed(2)} pp`,
              alert: ledger.anomalies.bad_rate_pct.status !== 'NORMAL',
              sub: `上月 ${ledger.headline.bad_rate_prev_pct.toFixed(2)}% · 有效评 ${ledger.headline.reviewed_orders.toLocaleString()} 单`,
            },
            {
              key: 'delay_rate_pct',
              title: '妥投自然日延迟率',
              value: `${ledger.headline.delay_rate_pct.toFixed(2)}%`,
              delta: `均超期 ${ledger.headline.avg_delay_days_when_delayed.toFixed(2)} 天`,
              alert: ledger.anomalies.delay_rate_pct.status !== 'NORMAL',
              sub: `上月延迟 ${ledger.headline.delay_rate_prev_pct.toFixed(2)}% · 烈度上月 ${ledger.headline.avg_delay_days_prev.toFixed(2)} 天`,
            },
            {
              key: 'avg_score',
              title: '当月平均体验分',
              value: `${ledger.headline.avg_score.toFixed(2)}`,
              delta: `准时差评 ${ledger.headline.ontime_bad_internal_pct.toFixed(2)}%`,
              alert: ledger.headline.avg_score < 3.9,
              sub: `满分 5.0 · 上月 ${ledger.headline.avg_score_prev.toFixed(2)}`,
            },
            {
              key: 'bad_rate_pct',
              title: '当月受差评波及 GMV',
              value: fmtCurrency(ledger.headline.bad_gmv, 'R$ '),
              delta: `占当月 ${((ledger.headline.bad_gmv / ledger.headline.product_gmv) * 100).toFixed(1)}%`,
              alert: false,
              sub: `当月商品 GMV ${fmtCurrency(ledger.headline.product_gmv, 'R$ ')}`,
            },
          ].map((kpi, idx) => (
            <div
              key={idx}
              onClick={() => idx < 3 && onSelectMetric(kpi.key)}
              className={`sheet-card p-3.5 cursor-pointer ${
                idx < 3 && focusMetric === kpi.key ? 'ring-1 ring-[#141517]' : 'hover:border-[#B9B4A9]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#5A606B]">{kpi.title}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenMetricDoc(kpi.key);
                  }}
                  className="text-[11px] text-[#1D4ED8] hover:underline flex items-center gap-0.5 cursor-pointer"
                >
                  <BookOpen className="w-3 h-3" />
                  口径
                </button>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span className="text-xl font-bold font-mono-num text-[#141517]">{kpi.value}</span>
                <span
                  className={`text-xs font-semibold font-mono-num px-1.5 py-0.5 rounded ${
                    kpi.alert ? 'bg-[#FDF2F2] text-[#C82333]' : 'bg-[#F3F4F6] text-[#374151]'
                  }`}
                >
                  {kpi.delta}
                </span>
              </div>
              <div className="mt-1.5 text-[11px] text-[#6B7280]">{kpi.sub}</div>
            </div>
          ))}
        </div>
      )}

      {ledger.dataset === 'custom_csv' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sheet-card p-3.5">
            <div className="text-xs text-[#5A606B]">当期汇总 ({ledger.schema.metricCol})</div>
            <div className="mt-1 text-xl font-bold font-mono-num">
              {ledger.headline.metric_curr.toLocaleString('zh-CN')}
            </div>
            <div className="mt-1 text-[11px] text-[#6B7280]">
              上期 ({ledger.prev_period})：{ledger.headline.metric_prev.toLocaleString('zh-CN')}
            </div>
          </div>
          <div className="sheet-card p-3.5">
            <div className="text-xs text-[#5A606B]">环比变动与滚动 Z-score</div>
            <div className="mt-1 text-xl font-bold font-mono-num">
              {ledger.headline.metric_wow_pct !== null
                ? `${ledger.headline.metric_wow_pct > 0 ? '+' : ''}${ledger.headline.metric_wow_pct}%`
                : '—'}
            </div>
            <div className="mt-1 text-[11px] text-[#6B7280]">
              Z = {ledger.anomaly.z_score} · 滚动基线 {ledger.anomaly.baseline_median.toLocaleString('zh-CN')}
            </div>
          </div>
          <div className="sheet-card p-3.5">
            <div className="text-xs text-[#5A606B]">异动判定状态</div>
            <div className="mt-1 flex items-center gap-2">
              {ledger.anomaly.status !== 'NORMAL' ? (
                <span className="inline-flex items-center gap-1 text-sm font-bold text-[#C82333]">
                  <AlertTriangle className="w-4 h-4" />
                  {ledger.anomaly.status}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-sm font-bold text-[#0F766E]">
                  <CheckCircle2 className="w-4 h-4" />
                  NORMAL（常态波动）
                </span>
              )}
            </div>
            <div className="mt-1 text-[11px] text-[#6B7280]">当期明细行数：{ledger.headline.row_count_curr}</div>
          </div>
        </div>
      )}

      {/* Anomaly Radar Chart Sheet */}
      <div className="sheet-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3 pb-3 border-b border-[#ECEAE4]">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-[#141517]">
                经营异动监测雷达 · {currentMetricMeta?.label}
              </h2>
              <span className="text-[11px] font-mono-num px-2 py-0.5 rounded bg-[#F3F1EC] text-[#141517]">
                检出 {anomalyCount} 个异动周期
              </span>
            </div>
            <p className="text-xs text-[#5A606B] mt-0.5">
              采用「前 4 期滚动中位数 + MAD 鲁棒 Z-score」防异常后反弹误报；点击任意节点即可实时切换该周期的确定性归因。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-[#5A606B]">周期:</span>
              <select
                value={selectedPeriod}
                onChange={(e) => onSelectPeriod(e.target.value)}
                className="px-2 py-1 rounded border border-[#D6D3CB] bg-white font-mono-num text-[#141517]"
              >
                {periods.slice(1).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            {datasetMode !== 'custom' && (
              <div className="flex items-center gap-1.5">
                <span className="text-[#5A606B]">监控指标:</span>
                <select
                  value={focusMetric}
                  onChange={(e) => onSelectMetric(e.target.value)}
                  className="px-2 py-1 rounded border border-[#D6D3CB] bg-white text-[#141517]"
                >
                  {metricOptions.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-1.5 bg-[#FAF9F6] px-2.5 py-1 rounded border border-[#E4E1DA]">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#5A606B]" />
              <span className="text-[#5A606B]">Z 阈值:</span>
              <input
                type="range"
                min={1.5}
                max={3.5}
                step={0.1}
                value={zThreshold}
                onChange={(e) => onChangeZ(Number(e.target.value))}
                className="w-16 accent-[#141517] cursor-pointer"
              />
              <span className="font-mono-num font-semibold w-7 text-right">{zThreshold.toFixed(1)}</span>
            </div>
          </div>
        </div>

        <EChartBox option={radarOption} height={265} onPointClick={(p) => periods.indexOf(p) > 0 && onSelectPeriod(p)} />
      </div>
    </section>
  );
}

import { useMemo, useState } from 'react';
import { ShieldAlert, CheckCircle2, Layers, ExternalLink } from 'lucide-react';
import type { CustomFactLedger, DomesticFactLedger, OlistFactLedger } from '../engine/types';
import { EChartBox } from './EChartBox';

const REPO_URL = 'https://github.com/xiazhengyu109-sudo/metricpulse-ai-workbench';
const PORTFOLIO_1_URL = 'https://xiazhengyu109-sudo.github.io/olist-experience-governance/';

interface DecompositionLabProps {
  ledger: DomesticFactLedger | OlistFactLedger | CustomFactLedger;
}

export function DecompositionLab({ ledger }: DecompositionLabProps) {
  const [domDecompTab, setDomDecompTab] = useState<'auto' | 'stratified' | 'pooled' | 'profit'>('auto');
  const [kitagawaDim, setKitagawaDim] = useState<'channel' | 'category' | 'user_tier'>('channel');
  const [sliceDim, setSliceDim] = useState<'channel' | 'category' | 'user_tier'>('channel');

  const activeDomTab: 'stratified' | 'pooled' | 'profit' =
    domDecompTab !== 'auto'
      ? domDecompTab
      : ledger.dataset === 'domestic_sandbox' && ledger.focus_metric === 'net_contrib_profit'
      ? 'profit'
      : ledger.dataset === 'domestic_sandbox' && ledger.simpson_paradox_alerts.length > 0
      ? 'stratified'
      : 'stratified';

  // Domestic Waterfall (Stratified LMDI / Pooled LMDI / Additive Profit)
  const domesticWaterfallOption = useMemo(() => {
    if (ledger.dataset !== 'domestic_sandbox') return null;

    const isProfit = activeDomTab === 'profit';
    const activeLmdi = activeDomTab === 'stratified' ? ledger.lmdi_gmv_stratified : ledger.lmdi_gmv;

    const items = isProfit
      ? ledger.additive_profit.components.map((c) => ({
          label: c.label,
          val: Number((c.contribution / 10000).toFixed(2)),
        }))
      : activeLmdi.factors.map((f) => ({
          label: f.label,
          val: Number((f.contribution / 10000).toFixed(2)),
        }));

    const totalDeltaWan = Number(
      ((isProfit ? ledger.additive_profit.total_delta : activeLmdi.total_delta) / 10000).toFixed(2)
    );

    const labels = [...items.map((i) => i.label), '合计变动'];
    const posVals = [...items.map((i) => (i.val >= 0 ? i.val : null)), totalDeltaWan >= 0 ? totalDeltaWan : null];
    const negVals = [...items.map((i) => (i.val < 0 ? i.val : null)), totalDeltaWan < 0 ? totalDeltaWan : null];

    return {
      animationDuration: 300,
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#141517',
        textStyle: { color: '#FAF9F6', fontSize: 12 },
        formatter: (params: any[]) => {
          const item = params.find((p) => p.value !== null && p.value !== undefined);
          if (!item) return '';
          return `<b>${item.name}</b><br/>变动贡献：${item.value > 0 ? '+' : ''}${item.value} 万元`;
        },
      },
      legend: {
        top: 0,
        left: 0,
        textStyle: { color: '#5A606B', fontSize: 11 },
        data: ['正向拉动 (万元)', '负向拖累 (万元)'],
      },
      grid: { left: 56, right: 16, top: 38, bottom: 44 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { color: '#374151', fontSize: 11, interval: 0, margin: 12 },
        axisLine: { lineStyle: { color: '#D6D3CB' } },
      },
      yAxis: {
        type: 'value',
        min: (value: { min: number }) => (value.min < 0 ? Math.floor(value.min * 1.32) : 0),
        max: (value: { max: number }) => (value.max > 0 ? Math.ceil(value.max * 1.2) : 0),
        splitLine: { lineStyle: { color: '#ECEAE4', type: 'dashed' } },
        axisLabel: { color: '#5A606B', fontSize: 11, formatter: '{value}万' },
      },
      series: [
        {
          name: '正向拉动 (万元)',
          type: 'bar',
          stack: 'contrib',
          barMaxWidth: 36,
          data: posVals,
          itemStyle: { color: '#0F766E', borderRadius: [3, 3, 0, 0] },
          label: {
            show: true,
            position: 'top',
            fontSize: 11,
            color: '#0F766E',
            formatter: (p: { value: number }) => `+${p.value}`,
          },
        },
        {
          name: '负向拖累 (万元)',
          type: 'bar',
          stack: 'contrib',
          barMaxWidth: 36,
          data: negVals,
          itemStyle: { color: '#C82333', borderRadius: [0, 0, 3, 3] },
          label: {
            show: true,
            position: 'bottom',
            fontSize: 11,
            color: '#C82333',
            formatter: (p: { value: number }) => `${p.value}`,
          },
        },
      ],
    };
  }, [ledger, activeDomTab]);

  // Domestic Kitagawa Rate vs Mix Chart
  const kitagawaOption = useMemo(() => {
    if (ledger.dataset !== 'domestic_sandbox') return null;
    const k = ledger.kitagawa_cvr[kitagawaDim];
    return {
      animationDuration: 300,
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#141517',
        textStyle: { color: '#FAF9F6', fontSize: 12 },
      },
      legend: {
        top: 0,
        left: 0,
        textStyle: { color: '#5A606B', fontSize: 11 },
        data: ['各分组自身转化贡献 (Rate)', '流量结构占比影响 (Mix)'],
      },
      grid: { left: 52, right: 16, top: 34, bottom: 38 },
      xAxis: {
        type: 'category',
        data: [...k.groups.map((g) => g.entity), '大盘合计'],
        axisLabel: { color: '#374151', fontSize: 11, interval: 0 },
        axisLine: { lineStyle: { color: '#D6D3CB' } },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECEAE4', type: 'dashed' } },
        axisLabel: { color: '#5A606B', fontSize: 11, formatter: '{value}pp' },
      },
      series: [
        {
          name: '各分组自身转化贡献 (Rate)',
          type: 'bar',
          barMaxWidth: 26,
          data: [...k.groups.map((g) => Number(g.rate_effect.toFixed(2))), k.rate_effect],
          itemStyle: { color: '#0F766E' },
        },
        {
          name: '流量结构占比影响 (Mix)',
          type: 'bar',
          barMaxWidth: 26,
          data: [...k.groups.map((g) => Number(g.mix_effect.toFixed(2))), k.mix_effect],
          itemStyle: { color: '#B45309' },
        },
      ],
    };
  }, [ledger, kitagawaDim]);

  // Olist 3-Way Same-Denominator Chart
  const olistThreeWayOption = useMemo(() => {
    if (ledger.dataset !== 'olist_real') return null;
    const comps = ledger.three_way_bad_decomp.components;
    return {
      animationDuration: 300,
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#141517',
        textStyle: { color: '#FAF9F6', fontSize: 12 },
      },
      legend: {
        top: 0,
        left: 0,
        textStyle: { color: '#5A606B', fontSize: 11 },
        data: [`上月 (${ledger.prev_period})`, `当月 (${ledger.period})`],
      },
      grid: { left: 50, right: 16, top: 34, bottom: 34 },
      xAxis: {
        type: 'category',
        data: comps.map((c) => c.label.replace(' (pp)', '')),
        axisLabel: { color: '#374151', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECEAE4', type: 'dashed' } },
        axisLabel: { color: '#5A606B', fontSize: 11, formatter: '{value}%' },
      },
      series: [
        {
          name: `上月 (${ledger.prev_period})`,
          type: 'bar',
          barMaxWidth: 28,
          data: comps.map((c) => c.prev),
          itemStyle: { color: '#94A3B8' },
          label: { show: true, position: 'top', fontSize: 11, formatter: '{c}%' },
        },
        {
          name: `当月 (${ledger.period})`,
          type: 'bar',
          barMaxWidth: 28,
          data: comps.map((c) => c.curr),
          itemStyle: { color: '#C82333' },
          label: { show: true, position: 'top', fontSize: 11, formatter: '{c}%' },
        },
      ],
    };
  }, [ledger]);

  // Olist AI Tag Bad GMV Chart
  const olistAiOption = useMemo(() => {
    if (ledger.dataset !== 'olist_real') return null;
    const tags = [...ledger.ai_tags].slice(0, 7).reverse();
    return {
      animationDuration: 300,
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#141517',
        textStyle: { color: '#FAF9F6', fontSize: 12 },
      },
      legend: {
        top: 0,
        left: 0,
        textStyle: { color: '#5A606B', fontSize: 11 },
        data: ['物流/履约侧', '商家/商品质量侧', '售后/其他'],
      },
      grid: { left: 128, right: 48, top: 30, bottom: 20 },
      xAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#ECEAE4', type: 'dashed' } },
        axisLabel: { color: '#5A606B', fontSize: 10 },
      },
      yAxis: {
        type: 'category',
        data: tags.map((t) => t.ai_primary_tag_cn),
        axisLabel: { color: '#374151', fontSize: 11 },
      },
      series: [
        {
          name: '物流/履约侧',
          type: 'bar',
          stack: 'ai',
          barMaxWidth: 18,
          data: tags.map((t) => (t.ai_owner.includes('物流') ? Math.round(t.bad_gmv) : 0)),
          itemStyle: { color: '#C82333' },
        },
        {
          name: '商家/商品质量侧',
          type: 'bar',
          stack: 'ai',
          barMaxWidth: 18,
          data: tags.map((t) =>
            t.ai_owner.includes('商家') || t.ai_owner.includes('商品') ? Math.round(t.bad_gmv) : 0
          ),
          itemStyle: { color: '#1D4ED8' },
        },
        {
          name: '售后/其他',
          type: 'bar',
          stack: 'ai',
          barMaxWidth: 18,
          data: tags.map((t) =>
            !t.ai_owner.includes('物流') && !t.ai_owner.includes('商家') && !t.ai_owner.includes('商品')
              ? Math.round(t.bad_gmv)
              : 0
          ),
          itemStyle: { color: '#9CA3AF' },
        },
      ],
    };
  }, [ledger]);

  // Custom CSV Bar Chart
  const customSliceOption = useMemo(() => {
    if (ledger.dataset !== 'custom_csv') return null;
    const top = [...ledger.dimension_slices].slice(0, 8).reverse();
    return {
      animationDuration: 300,
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: {
        top: 0,
        left: 0,
        textStyle: { color: '#5A606B', fontSize: 11 },
        data: ['正向增量', '负向拖累'],
      },
      grid: { left: 96, right: 48, top: 30, bottom: 24 },
      xAxis: { type: 'value', splitLine: { lineStyle: { color: '#ECEAE4', type: 'dashed' } } },
      yAxis: { type: 'category', data: top.map((s) => s.entity), axisLabel: { fontSize: 11 } },
      series: [
        {
          name: '正向增量',
          type: 'bar',
          stack: 'd',
          data: top.map((s) => (s.delta >= 0 ? s.delta : 0)),
          itemStyle: { color: '#0F766E' },
        },
        {
          name: '负向拖累',
          type: 'bar',
          stack: 'd',
          data: top.map((s) => (s.delta < 0 ? s.delta : 0)),
          itemStyle: { color: '#C82333' },
        },
      ],
    };
  }, [ledger]);

  if (ledger.dataset === 'domestic_sandbox') {
    const simpsonActive = ledger.simpson_paradox_alerts.length > 0;
    const chKitagawa = ledger.kitagawa_cvr.channel;
    const activeSlices = ledger.dimension_slices[sliceDim];
    const activeLmdi = activeDomTab === 'stratified' ? ledger.lmdi_gmv_stratified : ledger.lmdi_gmv;

    return (
      <section className="space-y-4">
        {/* Simpson's Paradox Guardrail Banner */}
        {simpsonActive && (
          <div className="rounded-md border-2 border-[#C82333] bg-[#FDF2F2] p-4">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-[#C82333] shrink-0 mt-0.5" />
              <div className="space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-num font-bold px-2 py-0.5 rounded bg-[#C82333] text-white">
                    SIMPSON_PARADOX_DETECTED
                  </span>
                  <span className="text-sm font-bold text-[#991B1B]">
                    确定性护栏已拦截辛普森悖论：禁止误判“全盘转化恶化”
                  </span>
                </div>
                <p className="text-[#7F1D1D] leading-relaxed">
                  {ledger.period} 大盘整体支付转化率表面下跌{' '}
                  <b className="font-mono-num">{ledger.headline.pay_cvr_delta_pp} pp</b>，但 Kitagawa 双拆解证实：
                  全部 <b className="font-mono-num">{chKitagawa.valid_subgroup_count} 个渠道自身转化率全部上涨</b>
                  （自身转化贡献 <b className="font-mono-num text-[#0F766E]">+{chKitagawa.rate_effect} pp</b>），
                  纯粹由低转化渠道「<b>{chKitagawa.dominant_mix_shift_entity}</b>」流量占比暴涨导致结构稀释
                  （流量结构影响 <b className="font-mono-num">{chKitagawa.mix_effect} pp</b>；残差 ={' '}
                  <span className="font-mono-num">{chKitagawa.residual}</span>）。下方左侧 GMV 瀑布图已自动切至
                  <b>「分渠道分层 LMDI」</b>以保持 100% 数学自洽（可切换「全盘 LMDI」对比结构稀释造成的错觉）。
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Dual Charts: Stratified/Pooled LMDI/Additive + Kitagawa */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="sheet-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2.5 border-b border-[#ECEAE4]">
              <div>
                <h3 className="text-sm font-bold text-[#141517]">
                  {activeDomTab === 'profit'
                    ? '营销后贡献净利 · 精确加法拆解（支持负值）'
                    : activeDomTab === 'stratified'
                    ? 'GMV 五因子 · 分渠道分层 LMDI（已剔除渠道结构稀释）'
                    : 'GMV 五因子 · 未分层全盘 LMDI（含渠道结构混杂）'}
                </h3>
                <p className="text-[11px] text-[#5A606B] mt-0.5">
                  {activeDomTab === 'profit'
                    ? `总净利变动 ${(ledger.additive_profit.total_delta / 10000).toFixed(2)} 万 · 残差 ${ledger.additive_profit.residual} · 头号同向项: ${ledger.additive_profit.top_aligned_driver}`
                    : activeDomTab === 'stratified'
                    ? `4 渠道各自做 5 因子拆解后汇总 · 总变动 ${(activeLmdi.total_delta / 10000).toFixed(2)} 万 · 残差 ${activeLmdi.residual}（与右侧 Kitagawa 100% 自洽）`
                    : `未分渠道直接拆大盘总漏斗 · 总变动 ${(activeLmdi.total_delta / 10000).toFixed(2)} 万 · 残差 ${activeLmdi.residual}${simpsonActive ? '（注意：受结构稀释污染！）' : ''}`}
                </p>
              </div>
              <div className="inline-flex rounded border border-[#D6D3CB] overflow-hidden text-[11px]">
                <button
                  type="button"
                  onClick={() => setDomDecompTab('stratified')}
                  className={`px-2 py-1 cursor-pointer ${
                    activeDomTab === 'stratified' ? 'bg-[#141517] text-white' : 'bg-white text-[#5A606B]'
                  }`}
                >
                  分层 LMDI
                </button>
                <button
                  type="button"
                  onClick={() => setDomDecompTab('pooled')}
                  className={`px-2 py-1 cursor-pointer ${
                    activeDomTab === 'pooled' ? 'bg-[#141517] text-white' : 'bg-white text-[#5A606B]'
                  }`}
                >
                  全盘 LMDI
                </button>
                <button
                  type="button"
                  onClick={() => setDomDecompTab('profit')}
                  className={`px-2 py-1 cursor-pointer ${
                    activeDomTab === 'profit' ? 'bg-[#141517] text-white' : 'bg-white text-[#5A606B]'
                  }`}
                >
                  净利加法
                </button>
              </div>
            </div>
            {domesticWaterfallOption && <EChartBox option={domesticWaterfallOption} height={245} />}
          </div>

          <div className="sheet-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2.5 border-b border-[#ECEAE4]">
              <div>
                <h3 className="text-sm font-bold text-[#141517]">
                  支付转化率 (CVR) · Kitagawa 比率 vs 结构双拆解
                </h3>
                <p className="text-[11px] text-[#5A606B] mt-0.5">
                  自身转化贡献{' '}
                  <span className="font-mono-num font-semibold text-[#0F766E]">
                    {ledger.kitagawa_cvr[kitagawaDim].rate_effect > 0 ? '+' : ''}
                    {ledger.kitagawa_cvr[kitagawaDim].rate_effect}pp
                  </span>{' '}
                  ｜ 流量结构影响{' '}
                  <span className="font-mono-num font-semibold text-[#B45309]">
                    {ledger.kitagawa_cvr[kitagawaDim].mix_effect > 0 ? '+' : ''}
                    {ledger.kitagawa_cvr[kitagawaDim].mix_effect}pp
                  </span>{' '}
                  ｜ 残差 = <span className="font-mono-num">{ledger.kitagawa_cvr[kitagawaDim].residual}</span>
                </p>
              </div>
              <div className="inline-flex rounded border border-[#D6D3CB] overflow-hidden text-[11px]">
                {(
                  [
                    ['channel', '渠道'],
                    ['category', '品类'],
                    ['user_tier', '新老客'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKitagawaDim(k)}
                    className={`px-2.5 py-1 cursor-pointer ${
                      kitagawaDim === k ? 'bg-[#141517] text-white' : 'bg-white text-[#5A606B]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            {kitagawaOption && <EChartBox option={kitagawaOption} height={245} />}
          </div>
        </div>

        {/* Dimension Contributor Table */}
        <div className="sheet-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#141517]" />
              <h3 className="text-sm font-bold text-[#141517]">
                维度贡献度核对表（{ledger.period} vs {ledger.prev_period}）
              </h3>
            </div>
            <div className="inline-flex rounded border border-[#D6D3CB] overflow-hidden text-xs">
              {(
                [
                  ['channel', '按渠道'],
                  ['category', '按品类'],
                  ['user_tier', '按新老客'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSliceDim(k)}
                  className={`px-2.5 py-1 cursor-pointer ${
                    sliceDim === k ? 'bg-[#141517] text-white' : 'bg-white text-[#5A606B]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E4E1DA] text-[#5A606B] text-left bg-[#FAF9F6]">
                  <th className="py-2 px-2.5 font-semibold">细分单元</th>
                  <th className="py-2 px-2.5 text-right font-semibold">当期 GMV</th>
                  <th className="py-2 px-2.5 text-right font-semibold">GMV 环比</th>
                  <th className="py-2 px-2.5 text-right font-semibold">GMV 降/增贡献占比</th>
                  <th className="py-2 px-2.5 text-right font-semibold">当期贡献净利</th>
                  <th className="py-2 px-2.5 text-right font-semibold">净利变动</th>
                  <th className="py-2 px-2.5 text-right font-semibold">自身 CVR 变动</th>
                  <th className="py-2 px-2.5 text-right font-semibold">投放 ROI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE4] font-mono-num">
                {activeSlices.map((row) => (
                  <tr key={row.entity} className="hover:bg-[#FAF9F6]">
                    <td className="py-2 px-2.5 font-sans font-semibold text-[#141517]">{row.entity}</td>
                    <td className="py-2 px-2.5 text-right">¥{(row.gmv_curr / 10000).toFixed(2)}万</td>
                    <td
                      className={`py-2 px-2.5 text-right font-semibold ${
                        row.gmv_pct_change < -10
                          ? 'text-[#C82333]'
                          : row.gmv_pct_change > 10
                          ? 'text-[#0F766E]'
                          : 'text-[#374151]'
                      }`}
                    >
                      {row.gmv_pct_change > 0 ? '+' : ''}
                      {row.gmv_pct_change}%
                    </td>
                    <td className="py-2 px-2.5 text-right text-[#5A606B]">
                      {row.gmv_contrib_share_pct !== null ? `${row.gmv_contrib_share_pct}%` : '微幅不计算'}
                    </td>
                    <td className="py-2 px-2.5 text-right">¥{(row.profit_curr / 10000).toFixed(2)}万</td>
                    <td
                      className={`py-2 px-2.5 text-right font-semibold ${
                        row.profit_delta < -20000
                          ? 'text-[#C82333]'
                          : row.profit_delta > 20000
                          ? 'text-[#0F766E]'
                          : 'text-[#374151]'
                      }`}
                    >
                      {row.profit_delta > 0 ? '+' : ''}
                      {(row.profit_delta / 10000).toFixed(2)}万
                    </td>
                    <td
                      className={`py-2 px-2.5 text-right font-semibold ${
                        row.cvr_delta_pp < -1
                          ? 'text-[#C82333]'
                          : row.cvr_delta_pp > 0.3
                          ? 'text-[#0F766E]'
                          : 'text-[#374151]'
                      }`}
                    >
                      {row.cvr_delta_pp > 0 ? '+' : ''}
                      {row.cvr_delta_pp} pp
                    </td>
                    <td className="py-2 px-2.5 text-right">{row.roi_curr.toFixed(2)}x</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    );
  }

  if (ledger.dataset === 'olist_real') {
    return (
      <section className="space-y-4">
        <div className="rounded-md border border-[#0F766E]/30 bg-[#F0FDFA] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-[#115E59]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              <b>跨库真实验证模式</b>：已与本地 SQL Server{' '}
              <code className="font-mono-num">OlistDB.dw.order_experience_master</code> 完成 12/12 项{' '}
              <b>0.00 误差核平</b>，并联动作品 1 全量 10,841 条 AI 差评分类标签。
            </span>
          </div>
          <div className="flex items-center gap-3">
            <a
              href={PORTFOLIO_1_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#0F766E] font-semibold hover:underline inline-flex items-center gap-1"
            >
              作品 1 完整看板与原声墙
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={`${REPO_URL}/blob/main/docs/02_reconciliation_proof.json`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1D4ED8] font-medium hover:underline inline-flex items-center gap-1"
            >
              SQL 对账存证
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="sheet-card p-4">
            <h3 className="text-sm font-bold text-[#141517]">
              同分母 1-2 星差评三拆解（{ledger.period} vs {ledger.prev_period}）
            </h3>
            <p className="text-[11px] text-[#5A606B] mb-2">
              三项贡献相加严丝合缝等于总差评率（{ledger.headline.bad_rate_pct}%，残差 {ledger.three_way_bad_decomp.residual}）；当月仅延迟单平均超期{' '}
              <b className="font-mono-num text-[#141517]">{ledger.headline.avg_delay_days_when_delayed} 天</b>。
            </p>
            {olistThreeWayOption && <EChartBox option={olistThreeWayOption} height={240} />}
          </div>

          <div className="sheet-card p-4">
            <h3 className="text-sm font-bold text-[#141517]">
              当月 AI 7 类非结构化差评受损 GMV 分布（BRL）
            </h3>
            <p className="text-[11px] text-[#5A606B] mb-2">
              直接联动作品 1 DeepSeek 10,841 条葡语差评打标结果，将结构化延迟与非结构化语义归因闭环。
            </p>
            {olistAiOption && <EChartBox option={olistAiOption} height={240} />}
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="sheet-card p-4 overflow-x-auto">
            <h3 className="text-sm font-bold text-[#141517] mb-2.5">当月受损 GMV Top 8 州</h3>
            <table className="w-full text-xs border-collapse font-mono-num">
              <thead>
                <tr className="border-b border-[#E4E1DA] bg-[#FAF9F6] text-[#5A606B] text-left">
                  <th className="py-1.5 px-2">州</th>
                  <th className="py-1.5 px-2 text-right">评价单</th>
                  <th className="py-1.5 px-2 text-right">延迟率</th>
                  <th className="py-1.5 px-2 text-right">差评率</th>
                  <th className="py-1.5 px-2 text-right">受损 GMV</th>
                  <th className="py-1.5 px-2 text-right">占比</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE4]">
                {ledger.top_states.map((s) => (
                  <tr key={s.customer_state} className={s.customer_state === 'RJ' ? 'bg-[#FDF2F2]/60' : ''}>
                    <td className="py-1.5 px-2 font-bold text-[#141517]">{s.customer_state}</td>
                    <td className="py-1.5 px-2 text-right">{s.reviewed_orders}</td>
                    <td className={`py-1.5 px-2 text-right ${s.delay_rate_pct > 15 ? 'text-[#C82333] font-semibold' : ''}`}>
                      {s.delay_rate_pct}%
                    </td>
                    <td className={`py-1.5 px-2 text-right ${s.bad_rate_pct > 20 ? 'text-[#C82333] font-semibold' : ''}`}>
                      {s.bad_rate_pct}%
                    </td>
                    <td className="py-1.5 px-2 text-right">{s.bad_gmv.toLocaleString('zh-CN')}</td>
                    <td className="py-1.5 px-2 text-right text-[#5A606B]">{s.bad_gmv_share_pct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="sheet-card p-4 overflow-x-auto">
            <h3 className="text-sm font-bold text-[#141517] mb-2.5">当月受损 GMV Top 8 品类（排除无明细 unknown）</h3>
            <table className="w-full text-xs border-collapse font-mono-num">
              <thead>
                <tr className="border-b border-[#E4E1DA] bg-[#FAF9F6] text-[#5A606B] text-left">
                  <th className="py-1.5 px-2 font-sans">品类</th>
                  <th className="py-1.5 px-2 text-right">评价单</th>
                  <th className="py-1.5 px-2 text-right">总差评率</th>
                  <th className="py-1.5 px-2 text-right">准时单差评</th>
                  <th className="py-1.5 px-2 text-right">受损 GMV</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE4]">
                {ledger.top_categories.map((c) => (
                  <tr
                    key={c.primary_category_en}
                    className={c.primary_category_en === 'office_furniture' ? 'bg-[#FDF2F2]/60' : ''}
                  >
                    <td className="py-1.5 px-2 font-sans font-medium text-[#141517]">{c.primary_category_en}</td>
                    <td className="py-1.5 px-2 text-right">{c.reviewed_orders}</td>
                    <td className="py-1.5 px-2 text-right">{c.bad_rate_pct}%</td>
                    <td className={`py-1.5 px-2 text-right ${c.ontime_bad_pct >= 15 ? 'text-[#C82333] font-semibold' : ''}`}>
                      {c.ontime_bad_pct}%
                    </td>
                    <td className="py-1.5 px-2 text-right">{c.bad_gmv.toLocaleString('zh-CN')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    );
  }

  // Custom CSV Dimension Decomposition
  return (
    <section className="sheet-card p-4">
      <h3 className="text-sm font-bold text-[#141517] mb-1">
        自定义表通用维度贡献拆解（按「{ledger.schema.dimCol}」）
      </h3>
      <p className="text-xs text-[#5A606B] mb-3">
        对比 {ledger.period} vs {ledger.prev_period} 各细分单元对「{ledger.schema.metricCol}」总变动的贡献。
      </p>
      {customSliceOption && <EChartBox option={customSliceOption} height={250} />}
    </section>
  );
}

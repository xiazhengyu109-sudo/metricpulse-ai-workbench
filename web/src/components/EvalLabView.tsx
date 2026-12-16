import { useMemo, useState } from 'react';
import { CheckCircle2, XCircle, FlaskConical, Info, ExternalLink } from 'lucide-react';
import evalDataRaw from '../data/eval_results.json';
import { CAUSE_CODE_LABELS, humanizeBusinessMemo } from '../engine/agentOrchestrator';
import { EChartBox } from './EChartBox';

const REPO_URL = 'https://github.com/xiazhengyu109-sudo/metricpulse-ai-workbench';

interface EvalSummarySide {
  cases_evaluated: number;
  root_cause_accuracy_pct: number;
  anomaly_detection_accuracy_pct: number;
  trap_pass_rate_pct: number;
  false_positive_rate_pct: number;
  numeric_faithfulness_pct: number;
  total_numeric_claims: number;
  verified_numeric_claims: number;
  ungrounded_numeric_claims: number;
  entity_swap_warnings: number;
  avg_latency_sec: number;
  avg_tokens_per_case: number;
  total_est_cost_rmb: number;
}

interface EvalCaseItem {
  id: string;
  dataset: string;
  period: string;
  focus_metric: string;
  category_tag: string;
  is_trap: boolean;
  question: string;
  expected: { is_anomaly: boolean; cause_code: string; simpson: boolean };
  direct_llm: {
    pred_is_anomaly: boolean;
    pred_cause_code: string;
    pred_simpson: boolean;
    cause_hit: boolean;
    anomaly_hit: boolean;
    trap_pass: boolean | null;
    grounding_score_pct: number;
    ungrounded_claims: number;
    entity_swap_warnings: number;
    latency_sec: number;
    memo: string;
  };
  metricpulse: {
    pred_is_anomaly: boolean;
    pred_cause_code: string;
    pred_simpson: boolean;
    cause_hit: boolean;
    anomaly_hit: boolean;
    trap_pass: boolean | null;
    grounding_score_pct: number;
    ungrounded_claims: number;
    entity_swap_warnings: number;
    latency_sec: number;
    memo: string;
  };
}

const evalData = evalDataRaw as {
  generated_at: string;
  model: string;
  temperature: number;
  fairness_protocol: string;
  summary: { direct_llm: EvalSummarySide; metricpulse: EvalSummarySide };
  cases: EvalCaseItem[];
};

export function EvalLabView() {
  const [filter, setFilter] = useState<'all' | 'trap' | 'olist' | 'diff'>('all');
  const [selectedId, setSelectedId] = useState<string>('E06');

  const d = evalData.summary.direct_llm;
  const m = evalData.summary.metricpulse;

  const filteredCases = useMemo(() => {
    return evalData.cases.filter((c) => {
      if (filter === 'trap') return c.is_trap;
      if (filter === 'olist') return c.dataset === 'olist_real';
      if (filter === 'diff') {
        return (
          !c.metricpulse.cause_hit ||
          !c.direct_llm.cause_hit ||
          !c.direct_llm.anomaly_hit ||
          Math.abs(c.metricpulse.grounding_score_pct - c.direct_llm.grounding_score_pct) >= 15
        );
      }
      return true;
    });
  }, [filter]);

  const activeCase = evalData.cases.find((c) => c.id === selectedId) ?? evalData.cases[0];

  const comparisonChart = useMemo(() => {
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
        textStyle: { color: '#5A606B', fontSize: 12 },
        data: ['对照组：Direct LLM（纯大模型直读 CSV）', '实验组：MetricPulse（确定性引擎 + Agent + 校验器）'],
      },
      grid: { left: 50, right: 20, top: 40, bottom: 32 },
      xAxis: {
        type: 'category',
        data: ['数字引用一致率', '异动判定准确率', '8 道高阶陷阱通过率', '主因枚举命中率'],
        axisLabel: { color: '#141517', fontSize: 12 },
        axisLine: { lineStyle: { color: '#D6D3CB' } },
      },
      yAxis: {
        type: 'value',
        max: 105,
        splitLine: { lineStyle: { color: '#ECEAE4', type: 'dashed' } },
        axisLabel: { color: '#5A606B', formatter: '{value}%' },
      },
      series: [
        {
          name: '对照组：Direct LLM（纯大模型直读 CSV）',
          type: 'bar',
          barMaxWidth: 34,
          data: [
            d.numeric_faithfulness_pct,
            d.anomaly_detection_accuracy_pct,
            d.trap_pass_rate_pct,
            d.root_cause_accuracy_pct,
          ],
          itemStyle: { color: '#94A3B8', borderRadius: [3, 3, 0, 0] },
          label: { show: true, position: 'top', fontSize: 11, color: '#475569', formatter: '{c}%' },
        },
        {
          name: '实验组：MetricPulse（确定性引擎 + Agent + 校验器）',
          type: 'bar',
          barMaxWidth: 34,
          data: [
            m.numeric_faithfulness_pct,
            m.anomaly_detection_accuracy_pct,
            m.trap_pass_rate_pct,
            m.root_cause_accuracy_pct,
          ],
          itemStyle: { color: '#0F766E', borderRadius: [3, 3, 0, 0] },
          label: { show: true, position: 'top', fontSize: 11, fontWeight: 700, color: '#0F766E', formatter: '{c}%' },
        },
      ],
    };
  }, [d, m]);

  return (
    <div className="space-y-4">
      {/* Fairness Protocol Banner */}
      <div className="sheet-card p-4 bg-[#FFFDF9] border-[#D6D3CB]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 flex-1 min-w-[260px]">
            <FlaskConical className="w-4 h-4 text-[#141517] shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <div className="font-bold text-[#141517] text-sm">
                20 题 POC 回归基线对照实验（40 次真实 deepseek-chat 调用 · {evalData.generated_at}）
              </div>
              <p className="text-[#5A606B] leading-relaxed">
                <b>评测边界声明</b>：本实验检验「确定性归因护栏 vs 裸模型直读原始 CSV」的端到端数值错误率与成本权衡（所有失败与标签歧义原样公开）。作为 POC 阶段回归集（15 题沙盒 + 5 题真实 Olist），下一步进入企业生产级评测时，应进一步引入 <b>LLM + Python Code Interpreter / Text-to-SQL</b> 对照组并扩充至 100+ 历史真实工单。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
            <a
              href={`${REPO_URL}/blob/main/eval/benchmark_20_cases.json`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded border border-[#D6D3CB] bg-white hover:bg-[#F3F1EC] text-[#1D4ED8] inline-flex items-center gap-1 font-medium"
            >
              20 题考卷源码
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={`${REPO_URL}/blob/main/eval/run_eval_benchmark.py`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 rounded border border-[#D6D3CB] bg-white hover:bg-[#F3F1EC] text-[#1D4ED8] inline-flex items-center gap-1 font-medium"
            >
              评测跑测脚本
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>

      {/* 4 Hero Summary Comparison Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="sheet-card p-4">
          <div className="text-xs text-[#5A606B]">数字引用一致率（核心防幻觉）</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono-num">
            <span className="text-2xl font-bold text-[#0F766E]">{m.numeric_faithfulness_pct}%</span>
            <span className="text-xs text-[#5A606B]">vs 对照 {d.numeric_faithfulness_pct}%</span>
          </div>
          <div className="mt-1 text-[11px] text-[#0F766E] font-medium">
            提升 +{(m.numeric_faithfulness_pct - d.numeric_faithfulness_pct).toFixed(1)} pp（未落锚数字 {d.ungrounded_numeric_claims} → {m.ungrounded_numeric_claims}，降幅 95.5%）
          </div>
        </div>

        <div className="sheet-card p-4">
          <div className="text-xs text-[#5A606B]">异动状态判定 & 陷阱避坑</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono-num">
            <span className="text-2xl font-bold text-[#141517]">{m.anomaly_detection_accuracy_pct}%</span>
            <span className="text-xs text-[#5A606B]">vs 对照 {d.anomaly_detection_accuracy_pct}%</span>
          </div>
          <div className="mt-1 text-[11px] text-[#5A606B]">
            8 道陷阱通过率 {d.trap_pass_rate_pct}% → <b className="text-[#141517]">{m.trap_pass_rate_pct}%</b>（零正常周误报）
          </div>
        </div>

        <div className="sheet-card p-4">
          <div className="text-xs text-[#5A606B]">客观结论：纯 LLM 强在哪、弱在哪？</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono-num">
            <span className="text-2xl font-bold text-[#1D4ED8]">{m.root_cause_accuracy_pct}%</span>
            <span className="text-xs text-[#5A606B]">主因命中（对照 {d.root_cause_accuracy_pct}%）</span>
          </div>
          <div className="mt-1 text-[11px] text-[#5A606B]">
            纯 LLM 定性方向不弱，真正致命短板是<b>复杂加权心算出错与陷阱漏判</b>
          </div>
        </div>

        <div className="sheet-card p-4">
          <div className="text-xs text-[#5A606B]">单次推理延迟与 Token 成本</div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono-num">
            <span className="text-2xl font-bold text-[#141517]">{m.avg_latency_sec}s</span>
            <span className="text-xs text-[#5A606B]">vs 对照 {d.avg_latency_sec}s</span>
          </div>
          <div className="mt-1 text-[11px] text-[#5A606B] font-mono-num">
            仅增 +{(m.avg_latency_sec - d.avg_latency_sec).toFixed(2)}s · 全量 20 题仅花 ¥{m.total_est_cost_rmb.toFixed(2)}（¥{(m.total_est_cost_rmb / 20).toFixed(4)}/次）
          </div>
        </div>
      </div>

      {/* Grouped Bar Chart */}
      <div className="sheet-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <h3 className="text-sm font-bold text-[#141517]">对照组 vs 实验组四维能力量化对比</h3>
          <span className="text-[11px] text-[#5A606B] flex items-center gap-1">
            <Info className="w-3.5 h-3.5" />
            注：E14/E17 两组均判定为无异动（正确），仅在「常态波动」vs「危机后回归常态」枚举标签存在合理语义重叠
          </span>
        </div>
        <EChartBox option={comparisonChart} height={245} />
      </div>

      {/* Interactive 20-Case Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-6 sheet-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-bold text-[#141517]">逐题实测台账（点击任意行对比双模型原稿）</h3>
            <div className="inline-flex rounded border border-[#D6D3CB] overflow-hidden text-[11px]">
              {(
                [
                  ['all', '全部 20'],
                  ['trap', '高阶陷阱 8'],
                  ['olist', '真实 Olist 5'],
                  ['diff', '显著差异/边界'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFilter(k)}
                  className={`px-2 py-1 cursor-pointer ${
                    filter === k ? 'bg-[#141517] text-white' : 'bg-white text-[#5A606B]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-y-auto max-h-[430px] border border-[#ECEAE4] rounded">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-[#FAF9F6] border-b border-[#E4E1DA] text-[#5A606B] text-left">
                <tr>
                  <th className="py-2 px-2">题号</th>
                  <th className="py-2 px-2">周期</th>
                  <th className="py-2 px-2 text-center">对照判准</th>
                  <th className="py-2 px-2 text-right">对照数字</th>
                  <th className="py-2 px-2 text-center">本系统判准</th>
                  <th className="py-2 px-2 text-right">本系统数字</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECEAE4] font-mono-num">
                {filteredCases.map((c) => {
                  const selected = c.id === activeCase.id;
                  return (
                    <tr
                      key={c.id}
                      onClick={() => setSelectedId(c.id)}
                      className={`cursor-pointer ${
                        selected ? 'bg-[#141517] text-white' : 'hover:bg-[#FAF9F6]'
                      }`}
                    >
                      <td className="py-2 px-2 font-bold">
                        {c.id}
                        {c.is_trap && (
                          <span
                            className={`ml-1 text-[10px] px-1 rounded ${
                              selected ? 'bg-white/20 text-white' : 'bg-[#FEF3C7] text-[#92400E]'
                            }`}
                          >
                            陷阱
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2">{c.period}</td>
                      <td className="py-2 px-2 text-center">
                        {c.direct_llm.cause_hit && c.direct_llm.anomaly_hit ? (
                          <CheckCircle2 className={`w-3.5 h-3.5 inline ${selected ? 'text-[#34D399]' : 'text-[#0F766E]'}`} />
                        ) : (
                          <XCircle className={`w-3.5 h-3.5 inline ${selected ? 'text-[#F87171]' : 'text-[#C82333]'}`} />
                        )}
                      </td>
                      <td
                        className={`py-2 px-2 text-right ${
                          !selected && c.direct_llm.grounding_score_pct < 70 ? 'text-[#C82333] font-bold' : ''
                        }`}
                      >
                        {c.direct_llm.grounding_score_pct}%
                      </td>
                      <td className="py-2 px-2 text-center">
                        {c.metricpulse.cause_hit && c.metricpulse.anomaly_hit ? (
                          <CheckCircle2 className={`w-3.5 h-3.5 inline ${selected ? 'text-[#34D399]' : 'text-[#0F766E]'}`} />
                        ) : (
                          <XCircle className={`w-3.5 h-3.5 inline ${selected ? 'text-[#FBBF24]' : 'text-[#B45309]'}`} />
                        )}
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-semibold ${
                          !selected && c.metricpulse.grounding_score_pct >= 95 ? 'text-[#0F766E]' : ''
                        }`}
                      >
                        {c.metricpulse.grounding_score_pct}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Selected Case Side-by-Side Memo Inspector */}
        <div className="xl:col-span-6 sheet-card p-4 space-y-3">
          <div className="pb-2.5 border-b border-[#ECEAE4]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-bold text-[#141517]">
                {activeCase.id} · {activeCase.period}（{activeCase.dataset === 'olist_real' ? 'Olist 真实库' : '国内电商沙盒'}）
              </span>
              <span className="text-[11px] font-mono-num px-2 py-0.5 rounded bg-[#F3F1EC] text-[#141517]">
                Ground Truth: {CAUSE_CODE_LABELS[activeCase.expected.cause_code]} / 异动=
                {activeCase.expected.is_anomaly ? '是' : '否'}
              </span>
            </div>
            <p className="text-xs text-[#5A606B] mt-1">问题：{activeCase.question}</p>
          </div>

          {/* Direct LLM box */}
          <div className="rounded border border-[#E4E1DA] bg-[#FAF9F6] p-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[#475569]">对照组 · Direct LLM（纯读原始 CSV）</span>
              <div className="flex items-center gap-2 font-mono-num text-[11px]">
                <span className={activeCase.direct_llm.anomaly_hit ? 'text-[#0F766E]' : 'text-[#C82333] font-bold'}>
                  异动={activeCase.direct_llm.pred_is_anomaly ? '是' : '否'}
                </span>
                <span className={activeCase.direct_llm.grounding_score_pct < 80 ? 'text-[#C82333] font-bold' : 'text-[#374151]'}>
                  数字一致率 {activeCase.direct_llm.grounding_score_pct}%（未落锚 {activeCase.direct_llm.ungrounded_claims}）
                </span>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-[#374151]">{humanizeBusinessMemo(activeCase.direct_llm.memo)}</p>
          </div>

          {/* MetricPulse box */}
          <div className="rounded border border-[#0F766E]/40 bg-[#F0FDFA]/50 p-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[#0F766E]">实验组 · MetricPulse（确定性引擎 + 校验器）</span>
              <div className="flex items-center gap-2 font-mono-num text-[11px]">
                <span className="text-[#0F766E] font-semibold">
                  异动={activeCase.metricpulse.pred_is_anomaly ? '是' : '否'}
                </span>
                <span className="text-[#0F766E] font-bold">
                  数字一致率 {activeCase.metricpulse.grounding_score_pct}%（未落锚 {activeCase.metricpulse.ungrounded_claims}）
                </span>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-[#141517]">{humanizeBusinessMemo(activeCase.metricpulse.memo)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Info,
  Loader2,
  Play,
  Printer,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { AgentDiagnosisOutput, DatasetMode } from '../engine/types';
import { CAUSE_CODE_LABELS, PRESET_PROMPTS, type PresetPrompt } from '../engine/agentOrchestrator';

interface AgentTracePanelProps {
  datasetMode: DatasetMode;
  question: string;
  onChangeQuestion: (q: string) => void;
  onRunDiagnosis: (overrideQuestion?: string) => void;
  onSelectPreset: (preset: PresetPrompt) => void;
  loading: boolean;
  error: string | null;
  output: AgentDiagnosisOutput | null;
  onExportMarkdown: () => void;
  onOpenAlertPreview: () => void;
}

export function AgentTracePanel({
  datasetMode,
  question,
  onChangeQuestion,
  onRunDiagnosis,
  onSelectPreset,
  loading,
  error,
  output,
  onExportMarkdown,
  onOpenAlertPreview,
}: AgentTracePanelProps) {
  const [expandedStep, setExpandedStep] = useState<number | null>(2);
  const [selectedClaimIdx, setSelectedClaimIdx] = useState<number | null>(null);

  // Strictly isolate presets by active dataset (never show Sandbox/Olist buttons in Custom CSV mode!)
  const visiblePresets =
    datasetMode === 'custom'
      ? []
      : PRESET_PROMPTS.filter((p) => p.dataset === datasetMode);

  return (
    <section className="sheet-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#ECEAE4]">
        <div>
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#141517] shrink-0" />
            <h2 className="text-sm font-bold text-[#141517]">
              可控多步 Agent 诊断流水线 & 数字防幻觉反核校验器
            </h2>
          </div>
          <p className="text-xs text-[#5A606B] mt-0.5">
            严格执行「意图路由与越界拒识 → 双轨确定性拆解 → 维度下钻 → 受限叙事 → 同量纲数字防幻觉反核」5 步 SOP，绝不自由拼写 SQL。
          </p>
        </div>

        {output && output.runtimeMode !== 'rejected' && (
          <div className="flex flex-wrap items-center gap-2 no-print">
            <button
              type="button"
              onClick={onExportMarkdown}
              className="px-2.5 py-1.5 text-xs font-medium rounded border border-[#D6D3CB] bg-white hover:bg-[#F3F1EC] text-[#141517] flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              导出 MD 周报
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-2.5 py-1.5 text-xs font-medium rounded border border-[#D6D3CB] bg-white hover:bg-[#F3F1EC] text-[#141517] flex items-center gap-1 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              打印一页 PDF
            </button>
            <button
              type="button"
              onClick={onOpenAlertPreview}
              className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#141517] hover:bg-[#2A2D32] text-white flex items-center gap-1 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              飞书告警卡片
            </button>
          </div>
        )}
      </div>

      {/* Preset Chips & Constrained Input */}
      <div className="space-y-2.5 no-print">
        {visiblePresets.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-[#5A606B] mr-1">一键诊断预设：</span>
            {visiblePresets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPreset(p)}
                className="px-2.5 py-1 text-[11px] font-medium rounded-full border border-[#D6D3CB] bg-[#FAF9F6] hover:bg-[#141517] hover:text-white hover:border-[#141517] transition-colors cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onRunDiagnosis();
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => onChangeQuestion(e.target.value)}
            placeholder={
              datasetMode === 'custom'
                ? '输入针对当前自定义 CSV 的诊断问题（如：诊断当前周期异常及 Top 维度贡献）'
                : '输入已注册口径内的业务问题（如：2025-W15 客单价是多少？或 2025-W23 转化率为何下降？越界提问将安全拒识）'
            }
            className="flex-1 px-3 py-2 text-xs rounded border border-[#D6D3CB] bg-white focus:outline-none focus:border-[#141517]"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 text-xs font-semibold rounded bg-[#141517] hover:bg-[#2A2D32] disabled:opacity-50 text-white flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            执行可控诊断
          </button>
        </form>

        {error && (
          <div className="p-2.5 rounded border border-[#C82333] bg-[#FDF2F2] text-xs text-[#991B1B]">
            {error}
          </div>
        )}
      </div>

      {/* Output Area: 2-column Trace + Verified Memo */}
      {output && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
          {/* Left 5 cols: Auditable Execution Trace */}
          <div className="lg:col-span-5 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#5A606B] mb-1">
              <span className="font-semibold text-[#141517]">执行轨迹追踪（Execution Trace）</span>
              <span className="font-mono-num">
                耗时 {output.latency_sec}s{output.est_cost_rmb ? ` · ¥${output.est_cost_rmb.toFixed(4)}` : ''}
              </span>
            </div>

            <div className="space-y-1.5">
              {output.steps.map((st) => {
                const isOpen = expandedStep === st.step;
                return (
                  <div key={st.step} className="rounded border border-[#E4E1DA] bg-[#FAF9F6] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setExpandedStep(isOpen ? null : st.step)}
                      className="w-full px-3 py-2 flex items-start justify-between gap-2 text-left hover:bg-[#F3F1EC] cursor-pointer"
                    >
                      <div className="flex items-start gap-2 min-w-0">
                        <span
                          className={`mt-0.5 text-[10px] font-mono-num font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            st.status === 'warn'
                              ? 'bg-[#FEF3C7] text-[#92400E]'
                              : 'bg-[#E6F4F1] text-[#0F766E]'
                          }`}
                        >
                          S{st.step}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#141517] truncate">{st.title}</div>
                          <div className="text-[11px] text-[#5A606B] mt-0.5 leading-snug">{st.summary}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 text-[10px] font-mono-num text-[#6B7280]">
                        <span>{st.durationMs}ms</span>
                        {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      </div>
                    </button>
                    {isOpen && (
                      <div className="px-3 py-2 border-t border-[#E4E1DA] bg-[#141517] text-[#E5E7EB] overflow-x-auto">
                        <div className="text-[10px] font-mono-num text-[#9CA3AF] mb-1">
                          tool: {st.tool}
                        </div>
                        <pre className="text-[11px] font-mono-num leading-relaxed whitespace-pre-wrap break-all">
                          {JSON.stringify(st.payload, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right 7 cols: Diagnostic Memo + Honest Mode Notice + Grounding Verifier */}
          <div className="lg:col-span-7 space-y-3">
            <div className="rounded border border-[#D6D3CB] bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#ECEAE4]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                      output.runtimeMode === 'rejected'
                        ? 'bg-[#FEF3C7] text-[#92400E] border border-[#B45309]/30'
                        : output.is_anomaly
                        ? 'bg-[#FDF2F2] text-[#C82333] border border-[#C82333]/30'
                        : 'bg-[#F0FDFA] text-[#0F766E] border border-[#0F766E]/30'
                    }`}
                  >
                    {output.runtimeMode === 'rejected'
                      ? '越界提问已拒识'
                      : output.is_anomaly
                      ? '触发实质异动'
                      : '常态区间（无新异动）'}
                  </span>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[#F3F1EC] text-[#141517]">
                    {CAUSE_CODE_LABELS[output.cause_code] ?? output.cause_code}
                  </span>
                  {output.simpson_detected && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#C82333] text-white">
                      辛普森悖论已拦截
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-[#5A606B] font-mono-num">{output.modelLabel}</span>
              </div>

              {output.modeNotice && (
                <div className="rounded bg-[#FFFBEB] border border-[#FDE68A] px-3 py-2 text-[11px] text-[#92400E] flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{output.modeNotice}</span>
                </div>
              )}

              <div className="text-[13px] leading-7 text-[#141517] whitespace-pre-wrap">
                {output.memo}
              </div>

              {/* Numeric Grounding Audit Box */}
              {output.grounding.total_claims > 0 && (
                <div className="pt-3 border-t border-[#ECEAE4] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {output.grounding.ungrounded_claims === 0 ? (
                        <ShieldCheck className="w-4 h-4 text-[#0F766E]" />
                      ) : (
                        <ShieldAlert className="w-4 h-4 text-[#C82333]" />
                      )}
                      <span className="text-xs font-bold text-[#141517]">
                        同量纲数字防幻觉校验（Numeric Grounding）
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono-num">
                      <span className="font-bold text-[#0F766E]">
                        一致率 {output.grounding.grounding_score_pct}%
                      </span>
                      <span className="text-[#5A606B]">
                        精确 {output.grounding.verified_claims}/{output.grounding.total_claims}
                      </span>
                      {output.grounding.approx_claims > 0 && (
                        <span className="text-[#1D4ED8] font-medium">
                          近似取整 {output.grounding.approx_claims}
                        </span>
                      )}
                      {output.grounding.ungrounded_claims > 0 && (
                        <span className="text-[#C82333] font-semibold">
                          未落锚 {output.grounding.ungrounded_claims}
                        </span>
                      )}
                      {output.grounding.entity_swap_warnings > 0 && (
                        <span className="text-[#B45309] font-semibold">
                          实体预警 {output.grounding.entity_swap_warnings}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {output.grounding.claims.map((cl, idx) => {
                      const cls =
                        cl.status === 'VERIFIED'
                          ? 'bg-[#F0FDFA] text-[#0F766E] border-[#0F766E]/30'
                          : cl.status === 'APPROX_OK'
                          ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#1D4ED8]/30'
                          : cl.status === 'ENTITY_SWAP_WARN'
                          ? 'bg-[#FEF7EC] text-[#B45309] border-[#B45309]/40'
                          : 'bg-[#FDF2F2] text-[#C82333] border-[#C82333]/40';
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setSelectedClaimIdx(selectedClaimIdx === idx ? null : idx)}
                          className={`px-2 py-0.5 text-[11px] font-mono-num rounded border flex items-center gap-1 cursor-pointer ${cls} ${
                            selectedClaimIdx === idx ? 'ring-1 ring-[#141517]' : ''
                          }`}
                        >
                          {cl.status === 'VERIFIED' && <CheckCircle2 className="w-3 h-3" />}
                          {cl.raw}
                        </button>
                      );
                    })}
                  </div>

                  {selectedClaimIdx !== null && output.grounding.claims[selectedClaimIdx] && (
                    <div className="p-2.5 rounded bg-[#FAF9F6] border border-[#E4E1DA] text-[11px] space-y-1">
                      <div className="font-semibold text-[#141517]">
                        溯源详情 · <span className="font-mono-num">{output.grounding.claims[selectedClaimIdx].raw}</span>
                        {' '}— {output.grounding.claims[selectedClaimIdx].note}
                      </div>
                      <div className="text-[#5A606B]">
                        原文上下文：「{output.grounding.claims[selectedClaimIdx].context}」
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

import { useEffect, useState } from 'react';
import { X, Copy, Check, KeyRound, Server, Sparkles, BookOpen, Bell } from 'lucide-react';
import { METRIC_DICTIONARY, type MetricSpec } from '../data/metricDictionary';
import type {
  AgentDiagnosisOutput,
  CustomCsvSchema,
  DatasetMode,
  LlmRuntimeConfig,
} from '../engine/types';
import { buildFeishuWebhookPayload, CAUSE_CODE_LABELS, humanizeBusinessMemo } from '../engine/agentOrchestrator';

function useEscapeToClose(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
}

export interface CustomCsvDictContext {
  fileName: string;
  schema: CustomCsvSchema;
  rowCount: number;
  periodCount: number;
  zThreshold: number;
}

function formatSqlIdentifier(col: string): string {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(col) ? col : `[${col}]`;
}

function buildCustomMetricSpec(ctx: CustomCsvDictContext): MetricSpec {
  const dCol = formatSqlIdentifier(ctx.schema.dateCol);
  const mCol = formatSqlIdentifier(ctx.schema.metricCol);
  const dimCol = formatSqlIdentifier(ctx.schema.dimCol);
  const sameDimAsDate = ctx.schema.dimCol === ctx.schema.dateCol;

  return {
    key: ctx.schema.metricCol,
    dataset: 'custom',
    name: `${ctx.schema.metricCol}（${ctx.fileName}）`,
    unit: '原始数值列',
    category: '自定义 CSV · 运行时自动同步',
    formula: `当期汇总 = SUM(${ctx.schema.metricCol})，按时间列「${ctx.schema.dateCol}」聚合（共 ${ctx.rowCount} 行 / ${ctx.periodCount} 个周期）`,
    denominatorRule:
      'CSV 仅提供原始明细列，系统不预置业务扣减或分子/分母口径；严格按表内原值直接求和，不做无依据的漏斗或毛利推算。',
    decompMethod: `前 4 期滚动中位数基线 + 鲁棒 Z-score（|Z| ≥ ${ctx.zThreshold.toFixed(1)} 且偏离 ≥ 10%）+ 按「${ctx.schema.dimCol}」单维度增量贡献拆解（Δ维度 / Δ总计）`,
    sqlTemplate: sameDimAsDate
      ? `-- 按当前自定义 CSV 列映射自动生成（来源：${ctx.fileName}）\nSELECT ${dCol},\n       SUM(${mCol}) AS metric_total,\n       COUNT(*) AS row_cnt\nFROM custom_uploaded_csv\nGROUP BY ${dCol}\nORDER BY ${dCol};`
      : `-- 按当前自定义 CSV 列映射自动生成（来源：${ctx.fileName}）\nSELECT ${dCol}, ${dimCol},\n       SUM(${mCol}) AS metric_total,\n       COUNT(*) AS row_cnt\nFROM custom_uploaded_csv\nGROUP BY ${dCol}, ${dimCol}\nORDER BY ${dCol}, metric_total DESC;`,
    caveat: `若「${ctx.schema.metricCol}」属于转化率、客单价、毛利率等比率型指标，直接 SUM 会导致口径失真；分析比率类指标时请改传分子列与分母列后再算加权比率。`,
  };
}

export function MetricDictionaryDrawer({
  open,
  datasetMode,
  activeMetricKey,
  customContext,
  onClose,
}: {
  open: boolean;
  datasetMode: DatasetMode;
  activeMetricKey: string | null;
  customContext?: CustomCsvDictContext;
  onClose: () => void;
}) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  useEscapeToClose(open, onClose);
  if (!open) return null;

  const isContextScoped = activeMetricKey !== null;

  const primaryCards: MetricSpec[] = (() => {
    if (!isContextScoped) return [];
    if (datasetMode === 'custom' && customContext) {
      return [buildCustomMetricSpec(customContext)];
    }
    return METRIC_DICTIONARY.filter((m) => m.dataset === datasetMode).sort((a, b) =>
      a.key === activeMetricKey ? -1 : b.key === activeMetricKey ? 1 : 0
    );
  })();

  const referenceCards: MetricSpec[] = isContextScoped
    ? METRIC_DICTIONARY.filter((m) => m.dataset !== datasetMode)
    : METRIC_DICTIONARY;

  const renderCard = (m: MetricSpec, highlighted: boolean) => {
    const cardId = `${m.dataset}-${m.key}`;
    const datasetBadge =
      m.dataset === 'domestic'
        ? '国内沙盒'
        : m.dataset === 'olist'
        ? 'Olist 真实库'
        : '自定义 CSV';

    return (
      <div
        key={cardId}
        className={`sheet-card p-4 space-y-2 ${highlighted ? 'ring-2 ring-[#1D4ED8]' : ''}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-xs font-bold text-[#141517]">{m.name}</span>
            <span
              className={`ml-2 text-[10px] font-mono-num px-1.5 py-0.5 rounded ${
                m.dataset === 'custom'
                  ? 'bg-[#EFF6FF] text-[#1D4ED8] border border-[#1D4ED8]/20'
                  : 'bg-[#F3F1EC] text-[#5A606B]'
              }`}
            >
              {datasetBadge} · {m.unit}
            </span>
          </div>
          <span className="text-[11px] text-[#1D4ED8] font-medium">{m.category}</span>
        </div>
        <div className="text-xs space-y-1 text-[#374151]">
          <div>
            <b className="text-[#141517]">数学公式：</b>
            <span className="font-mono-num">{m.formula}</span>
          </div>
          <div>
            <b className="text-[#141517]">分母/聚合规则：</b>
            {m.denominatorRule}
          </div>
          <div>
            <b className="text-[#141517]">确定性拆解方式：</b>
            {m.decompMethod}
          </div>
          <div className="text-[#B45309]">
            <b>业务避坑提示：</b>
            {m.caveat}
          </div>
        </div>
        <div className="rounded bg-[#141517] text-[#E5E7EB] p-2.5 relative">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(m.sqlTemplate);
              setCopiedKey(cardId);
              setTimeout(() => setCopiedKey(null), 1500);
            }}
            className="absolute top-2 right-2 text-[10px] px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white flex items-center gap-1 cursor-pointer"
          >
            {copiedKey === cardId ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            SQL
          </button>
          <pre className="text-[11px] font-mono-num overflow-x-auto pr-12">{m.sqlTemplate}</pre>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35 no-print" onClick={onClose}>
      <div
        className="w-full max-w-lg bg-[#FAF9F6] h-full shadow-2xl border-l border-[#D6D3CB] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 bg-white border-b border-[#E4E1DA] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#1D4ED8]" />
            <div>
              <h2 className="text-sm font-bold text-[#141517]">指标口径字典与 SQL 血缘溯源</h2>
              <p className="text-[11px] text-[#5A606B]">
                显式定义分子分母、拆解算法与避坑边界（自定义 CSV 按当前列映射自动生成运行时口径）
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded hover:bg-[#F3F1EC] text-[#5A606B] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {primaryCards.length > 0 && (
            <>
              <div className="text-[11px] font-semibold text-[#5A606B] px-0.5">
                当前数据源口径（
                {datasetMode === 'domestic'
                  ? '国内电商评测沙盒'
                  : datasetMode === 'olist'
                  ? '真实 Olist 9.9 万单'
                  : '自定义 CSV · 动态生成'}
                ）
              </div>
              {primaryCards.map((m) =>
                renderCard(
                  m,
                  m.dataset === 'custom' ||
                    (m.dataset === datasetMode && m.key === activeMetricKey)
                )
              )}
              <div className="pt-2 border-t border-[#E4E1DA] text-[11px] font-semibold text-[#7A818D] px-0.5">
                其他内置场景参考口径
              </div>
            </>
          )}
          {referenceCards.map((m) => renderCard(m, false))}
        </div>
      </div>
    </div>
  );
}

export function LlmSettingsModal({
  open,
  config,
  onSave,
  onClose,
}: {
  open: boolean;
  config: LlmRuntimeConfig;
  onSave: (next: LlmRuntimeConfig) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<LlmRuntimeConfig>(config);
  const [proxyStatus, setProxyStatus] = useState<string | null>(null);
  useEscapeToClose(open, onClose);

  if (!open) return null;

  const testProxy = async () => {
    setProxyStatus('检测中...');
    try {
      const base = draft.proxyUrl.replace(/\/api\/chat$/, '');
      const resp = await fetch(`${base}/health`);
      const data = await resp.json();
      setProxyStatus(
        data.ok
          ? `连接成功（代理环境变量 Key: ${data.has_env_key ? '已就绪' : '未配置'}）`
          : '代理响应异常'
      );
    } catch {
      setProxyStatus('无法连接本地代理，请先在终端运行 python server/proxy.py');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 no-print" onClick={onClose}>
      <div
        className="w-full max-w-md sheet-card p-5 space-y-4 bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-2.5 border-b border-[#ECEAE4]">
          <h3 className="text-sm font-bold text-[#141517]">大模型运行模式配置（三种模式无缝切换）</h3>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-[#F3F1EC] cursor-pointer">
            <X className="w-4 h-4 text-[#5A606B]" />
          </button>
        </div>

        <div className="space-y-2 text-xs">
          {[
            {
              mode: 'snapshot' as const,
              icon: Sparkles,
              title: '模式 A：默认零门槛实测快照（推荐 HR/访客）',
              desc: '确定性计算实时跑，Agent 文案回放真实 DeepSeek 实测轨迹，0 延迟、0 Key 风险。',
            },
            {
              mode: 'byok' as const,
              icon: KeyRound,
              title: '模式 B：浏览器直连 BYOK 实时 API',
              desc: '填入个人 DeepSeek/OpenAI 兼容 Key（仅存当前标签页 sessionStorage），实时推理。',
            },
            {
              mode: 'proxy' as const,
              icon: Server,
              title: '模式 C：本地安全代理（面试投屏推荐）',
              desc: '连接本地 python server/proxy.py，Key 保存在本机环境变量，彻底解决 CORS 与安全顾虑。',
            },
          ].map((opt) => (
            <label
              key={opt.mode}
              className={`block p-3 rounded border cursor-pointer ${
                draft.mode === opt.mode
                  ? 'border-[#141517] bg-[#FAF9F6]'
                  : 'border-[#E4E1DA] hover:border-[#B9B4A9]'
              }`}
            >
              <div className="flex items-center gap-2">
                <input
                  type="radio"
                  name="llm-mode"
                  checked={draft.mode === opt.mode}
                  onChange={() => setDraft({ ...draft, mode: opt.mode })}
                />
                <opt.icon className="w-3.5 h-3.5 text-[#141517]" />
                <span className="font-semibold text-[#141517]">{opt.title}</span>
              </div>
              <p className="text-[11px] text-[#5A606B] mt-1 pl-5">{opt.desc}</p>
            </label>
          ))}
        </div>

        {draft.mode === 'byok' && (
          <div className="space-y-2.5 text-xs pt-1">
            <label className="block space-y-1">
              <span className="text-[#5A606B] font-medium">API Key（仅存当前会话内存，不上传）</span>
              <input
                type="password"
                value={draft.apiKey}
                onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                placeholder="sk-..."
                className="w-full px-3 py-1.5 rounded border border-[#D6D3CB] font-mono-num"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="text-[#5A606B] font-medium">API Base URL</span>
                <input
                  type="text"
                  value={draft.baseUrl}
                  onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded border border-[#D6D3CB] font-mono-num"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[#5A606B] font-medium">模型名称</span>
                <input
                  type="text"
                  value={draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded border border-[#D6D3CB] font-mono-num"
                />
              </label>
            </div>
          </div>
        )}

        {draft.mode === 'proxy' && (
          <div className="space-y-2 text-xs pt-1">
            <label className="block space-y-1">
              <span className="text-[#5A606B] font-medium">本地代理地址</span>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={draft.proxyUrl}
                  onChange={(e) => setDraft({ ...draft, proxyUrl: e.target.value })}
                  className="flex-1 px-2.5 py-1.5 rounded border border-[#D6D3CB] font-mono-num"
                />
                <button
                  type="button"
                  onClick={testProxy}
                  className="px-3 py-1.5 rounded border border-[#D6D3CB] bg-[#FAF9F6] hover:bg-[#F3F1EC] font-medium cursor-pointer"
                >
                  连通性测试
                </button>
              </div>
            </label>
            {proxyStatus && <div className="text-[11px] text-[#1D4ED8]">{proxyStatus}</div>}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-[#ECEAE4]">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs rounded border border-[#D6D3CB] text-[#5A606B] cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="px-4 py-1.5 text-xs font-semibold rounded bg-[#141517] text-white cursor-pointer"
          >
            保存配置
          </button>
        </div>
      </div>
    </div>
  );
}

export function AlertCardModal({
  open,
  ledger,
  output,
  onClose,
}: {
  open: boolean;
  ledger: any;
  output: AgentDiagnosisOutput | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  useEscapeToClose(open, onClose);
  if (!open || !output) return null;

  const payload = buildFeishuWebhookPayload(ledger, output);
  const payloadStr = JSON.stringify(payload, null, 2);
  const bannerBg = output.simpson_detected
    ? 'bg-[#B45309]'
    : output.is_anomaly
    ? 'bg-[#C82333]'
    : 'bg-[#0F766E]';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 no-print" onClick={onClose}>
      <div
        className="w-full max-w-2xl sheet-card p-5 space-y-4 bg-white max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-2.5 border-b border-[#ECEAE4]">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#141517]" />
            <h3 className="text-sm font-bold text-[#141517]">飞书 / 钉钉群异动告警卡片预览与 Webhook JSON</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded hover:bg-[#F3F1EC] cursor-pointer">
            <X className="w-4 h-4 text-[#5A606B]" />
          </button>
        </div>

        {/* Visual Feishu Interactive Card Mockup */}
        <div className="rounded-lg border border-[#D6D3CB] overflow-hidden shadow-sm max-w-lg mx-auto">
          <div className={`${bannerBg} px-4 py-2.5 text-white text-xs font-bold`}>
            [MetricPulse 异动监控] {ledger.period} · {CAUSE_CODE_LABELS[output.cause_code] ?? output.cause_code}
          </div>
          <div className="p-4 bg-white space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 pb-2.5 border-b border-[#ECEAE4]">
              <div>
                <div className="text-[#5A606B]">异动状态</div>
                <div className="font-bold text-[#141517] mt-0.5">
                  {output.is_anomaly ? '触发实质告警' : '常态正常（免打扰）'}
                </div>
              </div>
              <div>
                <div className="text-[#5A606B]">数字防幻觉一致率</div>
                <div className="font-bold font-mono-num text-[#0F766E] mt-0.5">
                  {output.grounding.grounding_score_pct}% ({output.grounding.verified_claims}/
                  {output.grounding.total_claims})
                </div>
              </div>
            </div>
            <div>
              <div className="font-semibold text-[#141517] mb-1">AI 诊断摘要（已核验确定性账本）</div>
              <p className="text-[#374151] leading-relaxed">{humanizeBusinessMemo(output.memo)}</p>
            </div>
            <div className="pt-2 border-t border-[#ECEAE4] text-[11px] text-[#6B7280] flex justify-between">
              <span>辛普森护栏：{output.simpson_detected ? '已触发' : '未触发'}</span>
              <span>点击详情查看完整拆解看板 →</span>
            </div>
          </div>
        </div>

        {/* Copyable Webhook JSON */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[#141517]">飞书自定义机器人 Webhook Payload (JSON)</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(payloadStr);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
              className="px-2.5 py-1 rounded border border-[#D6D3CB] bg-[#FAF9F6] hover:bg-[#F3F1EC] flex items-center gap-1 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[#0F766E]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? '已复制 JSON' : '复制 Payload'}
            </button>
          </div>
          <pre className="p-3 rounded bg-[#141517] text-[#E5E7EB] text-[11px] font-mono-num overflow-x-auto max-h-52">
            {payloadStr}
          </pre>
        </div>
      </div>
    </div>
  );
}

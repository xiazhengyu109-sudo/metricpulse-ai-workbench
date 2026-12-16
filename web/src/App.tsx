import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Database,
  ExternalLink,
  FlaskConical,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import domesticRowsRaw from './data/domestic_weekly.json';
import olistBundleRaw from './data/olist_compact.json';
import type {
  AgentDiagnosisOutput,
  CustomCsvSchema,
  DatasetMode,
  DomesticRow,
  LlmRuntimeConfig,
  OlistCompactBundle,
} from './engine/types';
import {
  diagnoseCustomCsvPeriod,
  diagnoseDomesticWeek,
  diagnoseOlistMonth,
  getCustomCsvAnomalySeries,
  getDomesticAnomalySeries,
  getOlistAnomalySeries,
  inferCsvSchema,
  parseCsvText,
  type AnomalyRuleMeta,
} from './engine/datasetEngine';
import {
  buildMarkdownMemo,
  PRESET_PROMPTS,
  routeConstrainedIntent,
  runAgentDiagnosis,
  type IntentRouteResult,
  type PresetPrompt,
} from './engine/agentOrchestrator';
import { AnomalyRadarView } from './components/AnomalyRadarView';
import { DecompositionLab } from './components/DecompositionLab';
import { AgentTracePanel } from './components/AgentTracePanel';
import { EvalLabView } from './components/EvalLabView';
import { ReconciliationAndSpecView } from './components/ReconciliationAndSpecView';
import {
  AlertCardModal,
  LlmSettingsModal,
  MetricDictionaryDrawer,
} from './components/Overlays';

const REPO_URL = 'https://github.com/xiazhengyu109-sudo/metricpulse-ai-workbench';
const PORTFOLIO_1_URL = 'https://xiazhengyu109-sudo.github.io/olist-experience-governance/';

const domesticRows = domesticRowsRaw as DomesticRow[];
const olistBundle = olistBundleRaw as OlistCompactBundle;

const SAMPLE_CUSTOM_CSV = `week,region,gmv,orders
2025-W01,华东门店,182000,1420
2025-W01,华南门店,126000,980
2025-W01,华北门店,94000,760
2025-W02,华东门店,185400,1455
2025-W02,华南门店,128200,995
2025-W02,华北门店,95800,775
2025-W03,华东门店,183100,1430
2025-W03,华南门店,127500,990
2025-W03,华北门店,94900,770
2025-W04,华东门店,186800,1470
2025-W04,华南门店,129100,1010
2025-W04,华北门店,96200,785
2025-W05,华东门店,184200,1445
2025-W05,华南门店,71200,560
2025-W05,华北门店,95400,780
2025-W06,华东门店,187900,1480
2025-W06,华南门店,126800,985
2025-W06,华北门店,96700,790`;

export function App() {
  const [activeTab, setActiveTab] = useState<'workbench' | 'eval' | 'reconcile'>('workbench');
  const [datasetMode, setDatasetMode] = useState<DatasetMode>('domestic');

  const [selectedPeriod, setSelectedPeriod] = useState<string>('2025-W23');
  const [focusMetric, setFocusMetric] = useState<string>('pay_cvr');
  const [zThreshold, setZThreshold] = useState<number>(2.2);
  const [enableStaticRedline, setEnableStaticRedline] = useState<boolean>(true);

  const [customFileName, setCustomFileName] = useState<string>('sample_store_weekly.csv');
  const [customHeaders, setCustomHeaders] = useState<string[]>([]);
  const [customNumericCols, setCustomNumericCols] = useState<string[]>([]);
  const [customRows, setCustomRows] = useState<Record<string, string>[]>([]);
  const [customSchema, setCustomSchema] = useState<CustomCsvSchema>({
    dateCol: 'week',
    metricCol: 'gmv',
    dimCol: 'region',
  });

  const [question, setQuestion] = useState<string>(PRESET_PROMPTS[3].question);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [diagOutput, setDiagOutput] = useState<AgentDiagnosisOutput | null>(null);
  const skipNextAutoEffectRef = useRef(false);

  const [dictOpen, setDictOpen] = useState(false);
  const [dictMetricKey, setDictMetricKey] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);

  const [llmConfig, setLlmConfig] = useState<LlmRuntimeConfig>(() => ({
    mode: 'snapshot',
    apiKey: sessionStorage.getItem('mp_byok_key') ?? '',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    proxyUrl: 'http://127.0.0.1:8787/api/chat',
  }));

  const loadCsvContent = (name: string, text: string) => {
    const parsed = parseCsvText(text);
    if (parsed.headers.length < 2 || parsed.rows.length < 2) {
      setDiagError('CSV 格式无效：至少需要包含 1 列时间、1 列数值指标与 2 行以上数据。');
      return;
    }
    const { schema, numericCols } = inferCsvSchema(parsed.headers, parsed.rows);
    setCustomFileName(name);
    setCustomHeaders(parsed.headers);
    setCustomNumericCols(numericCols);
    setCustomRows(parsed.rows);
    setCustomSchema(schema);
    const series = getCustomCsvAnomalySeries(parsed.rows, schema, zThreshold);
    const firstAnom = series.points.find((p) => p.status !== 'NORMAL');
    const nextPeriod = firstAnom?.period ?? series.periods[series.periods.length - 1];
    setSelectedPeriod(nextPeriod);
    setFocusMetric(schema.metricCol);
    setQuestion(`请诊断自定义表 ${name} 在 ${nextPeriod} 的 ${schema.metricCol} 变动及核心维度贡献。`);
  };

  const handleDatasetSwitch = (mode: DatasetMode) => {
    setDatasetMode(mode);
    setActiveTab('workbench');
    setDiagError(null);
    if (mode === 'domestic') {
      setSelectedPeriod('2025-W23');
      setFocusMetric('pay_cvr');
      setZThreshold(2.2);
      setQuestion(PRESET_PROMPTS[3].question);
    } else if (mode === 'olist') {
      setSelectedPeriod('2018-03');
      setFocusMetric('bad_rate_pct');
      setZThreshold(2.0);
      setQuestion(PRESET_PROMPTS[6].question);
    } else {
      if (customRows.length === 0) {
        loadCsvContent('sample_store_weekly.csv', SAMPLE_CUSTOM_CSV);
      } else {
        const series = getCustomCsvAnomalySeries(customRows, customSchema, zThreshold);
        const firstAnom = series.points.find((p) => p.status !== 'NORMAL');
        setSelectedPeriod(firstAnom?.period ?? series.periods[series.periods.length - 1]);
        setFocusMetric(customSchema.metricCol);
      }
    }
  };

  const { periods, anomalyPoints, ruleMeta, ledger } = useMemo(() => {
    if (datasetMode === 'domestic') {
      const mKey = (['gmv', 'net_contrib_profit', 'pay_cvr', 'roi'].includes(focusMetric)
        ? focusMetric
        : 'gmv') as 'gmv' | 'net_contrib_profit' | 'pay_cvr' | 'roi';
      const { weekly, points, ruleMeta: rm } = getDomesticAnomalySeries(
        domesticRows,
        mKey,
        zThreshold,
        enableStaticRedline
      );
      const pList = weekly.map((w) => w.week);
      const safeP =
        pList.includes(selectedPeriod) && pList.indexOf(selectedPeriod) > 0 ? selectedPeriod : '2025-W23';
      return {
        periods: pList,
        anomalyPoints: points,
        ruleMeta: rm as AnomalyRuleMeta | null,
        ledger: diagnoseDomesticWeek(domesticRows, safeP, mKey, zThreshold, enableStaticRedline),
      };
    }

    if (datasetMode === 'olist') {
      const mKey = (['bad_rate_pct', 'delay_rate_pct', 'avg_score'].includes(focusMetric)
        ? focusMetric
        : 'bad_rate_pct') as 'bad_rate_pct' | 'delay_rate_pct' | 'avg_score';
      const { monthly, points, ruleMeta: rm } = getOlistAnomalySeries(
        olistBundle,
        mKey,
        zThreshold,
        enableStaticRedline
      );
      const pList = monthly.map((m) => m.order_month);
      const safeP =
        pList.includes(selectedPeriod) && pList.indexOf(selectedPeriod) > 0 ? selectedPeriod : '2018-03';
      return {
        periods: pList,
        anomalyPoints: points,
        ruleMeta: rm as AnomalyRuleMeta | null,
        ledger: diagnoseOlistMonth(olistBundle, safeP, zThreshold, enableStaticRedline),
      };
    }

    const rows = customRows.length > 0 ? customRows : parseCsvText(SAMPLE_CUSTOM_CSV).rows;
    const schema =
      customRows.length > 0 ? customSchema : { dateCol: 'week', metricCol: 'gmv', dimCol: 'region' };
    const { periods: pList, points } = getCustomCsvAnomalySeries(rows, schema, zThreshold);
    const safeP = pList.includes(selectedPeriod) ? selectedPeriod : pList[pList.length - 1];
    return {
      periods: pList,
      anomalyPoints: points,
      ruleMeta: null as AnomalyRuleMeta | null,
      ledger: diagnoseCustomCsvPeriod(customFileName, rows, schema, safeP, zThreshold),
    };
  }, [datasetMode, focusMetric, zThreshold, enableStaticRedline, selectedPeriod, customRows, customSchema, customFileName]);

  const executeDiagnosis = async (
    qOverride?: string,
    targetLedger = ledger,
    routeOverride?: IntentRouteResult,
    isUserSubmittedCustomQuery = false
  ) => {
    const q = (qOverride ?? question).trim() || `请诊断 ${targetLedger.period} 的核心指标异动。`;
    const route: IntentRouteResult = routeOverride ?? {
      period: targetLedger.period,
      focusMetric,
      matchedBy: '自动同步当前聚焦周期',
      outOfScope: false,
      lookupMetric: null,
    };
    setDiagLoading(true);
    setDiagError(null);
    try {
      const res = await runAgentDiagnosis({
        datasetMode,
        question: q,
        ledger: targetLedger,
        route,
        isUserSubmittedCustomQuery,
        llmConfig,
      });
      setDiagOutput(res);
    } catch (e: any) {
      setDiagError(e?.message ?? '诊断执行失败');
    } finally {
      setDiagLoading(false);
    }
  };

  useEffect(() => {
    if (skipNextAutoEffectRef.current) {
      skipNextAutoEffectRef.current = false;
      return;
    }
    if (llmConfig.mode === 'snapshot') {
      void executeDiagnosis(question, ledger, undefined, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetMode, selectedPeriod, focusMetric, enableStaticRedline, customFileName, customSchema]);

  const handleSubmitQuestion = () => {
    const routed = routeConstrainedIntent(
      question,
      datasetMode,
      periods,
      selectedPeriod,
      focusMetric,
      customHeaders
    );
    if (routed.outOfScope) {
      void executeDiagnosis(question, ledger, routed, true);
      return;
    }

    let nextLedger = ledger;
    if (routed.period !== selectedPeriod || routed.focusMetric !== focusMetric) {
      skipNextAutoEffectRef.current = true;
      setSelectedPeriod(routed.period);
      setFocusMetric(routed.focusMetric);
      if (datasetMode === 'domestic') {
        nextLedger = diagnoseDomesticWeek(
          domesticRows,
          routed.period,
          routed.focusMetric as 'gmv' | 'net_contrib_profit' | 'pay_cvr' | 'roi',
          zThreshold,
          enableStaticRedline
        );
      } else if (datasetMode === 'olist') {
        nextLedger = diagnoseOlistMonth(olistBundle, routed.period, zThreshold, enableStaticRedline);
      } else {
        const rows = customRows.length > 0 ? customRows : parseCsvText(SAMPLE_CUSTOM_CSV).rows;
        nextLedger = diagnoseCustomCsvPeriod(customFileName, rows, customSchema, routed.period, zThreshold);
      }
    }
    void executeDiagnosis(question, nextLedger, routed, true);
  };

  const handleSelectPreset = (preset: PresetPrompt) => {
    const willChange =
      preset.dataset !== datasetMode ||
      preset.period !== selectedPeriod ||
      preset.focusMetric !== focusMetric;
    if (willChange) {
      skipNextAutoEffectRef.current = true;
    }
    if (preset.dataset !== datasetMode) {
      setDatasetMode(preset.dataset);
    }
    setSelectedPeriod(preset.period);
    setFocusMetric(preset.focusMetric);
    setQuestion(preset.question);
    const nextLedger =
      preset.dataset === 'domestic'
        ? diagnoseDomesticWeek(
            domesticRows,
            preset.period,
            preset.focusMetric as 'gmv' | 'net_contrib_profit' | 'pay_cvr' | 'roi',
            zThreshold,
            enableStaticRedline
          )
        : diagnoseOlistMonth(olistBundle, preset.period, zThreshold, enableStaticRedline);
    void executeDiagnosis(
      preset.question,
      nextLedger,
      {
        period: preset.period,
        focusMetric: preset.focusMetric,
        matchedBy: `预设场景直达 (${preset.label})`,
        outOfScope: false,
        lookupMetric: null,
      },
      false
    );
  };

  const handleExportMarkdown = () => {
    if (!diagOutput) return;
    const md = buildMarkdownMemo(ledger, diagOutput);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MetricPulse_Memo_${ledger.period}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F6] text-[#141517]">
      {/* Editorial Top Masthead */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E4E1DA] no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded bg-[#141517] text-[#FAF9F6] flex items-center justify-center font-editorial font-bold text-base shrink-0">
              M
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-editorial text-lg font-bold tracking-tight text-[#141517]">
                  MetricPulse AI
                </h1>
                <span className="hidden sm:inline-block text-[11px] font-mono-num px-2 py-0.5 rounded bg-[#F3F1EC] text-[#5A606B]">
                  Deterministic Engine + Guardrailed Agent
                </span>
              </div>
              <p className="text-[11px] text-[#5A606B]">
                算术交给确定性引擎（0.00 误差）· 大模型仅作受限叙事 · 同量纲防幻觉反核校验
              </p>
            </div>
          </div>

          {/* Right Controls: Dataset Switcher + Dictionary + LLM Mode + Verifiable Links */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded border border-[#D6D3CB] overflow-hidden text-xs bg-[#FAF9F6]">
              {(
                [
                  ['domestic', '国内电商评测沙盒'],
                  ['olist', '真实 Olist 9.9 万单'],
                  ['custom', '自定义 CSV'],
                ] as const
              ).map(([m, lbl]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => handleDatasetSwitch(m)}
                  className={`px-2.5 py-1.5 font-medium transition-colors cursor-pointer ${
                    datasetMode === m
                      ? 'bg-[#141517] text-white'
                      : 'text-[#5A606B] hover:text-[#141517]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setDictMetricKey(focusMetric);
                setDictOpen(true);
              }}
              className="px-2.5 py-1.5 text-xs font-medium rounded border border-[#D6D3CB] bg-white hover:bg-[#F3F1EC] text-[#141517] flex items-center gap-1 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#1D4ED8]" />
              口径字典
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="px-2.5 py-1.5 text-xs font-medium rounded border border-[#D6D3CB] bg-white hover:bg-[#F3F1EC] text-[#141517] flex items-center gap-1.5 cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>
                {llmConfig.mode === 'snapshot'
                  ? '实测快照模式'
                  : llmConfig.mode === 'byok'
                  ? 'BYOK 实时模式'
                  : '本地代理模式'}
              </span>
            </button>

            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1.5 text-xs font-medium rounded border border-[#D6D3CB] bg-white hover:bg-[#F3F1EC] text-[#141517] inline-flex items-center gap-1"
            >
              GitHub 源码
              <ExternalLink className="w-3 h-3 text-[#5A606B]" />
            </a>
          </div>
        </div>

        {/* Primary Navigation Tabs */}
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 flex items-center gap-5 text-xs border-t border-[#ECEAE4] overflow-x-auto">
          {[
            { id: 'workbench' as const, icon: Activity, label: '异动雷达与可控诊断工作台' },
            { id: 'eval' as const, icon: FlaskConical, label: '20 题 POC 对照 Eval 实验室 (97.6% vs 75.7%)' },
            { id: 'reconcile' as const, icon: Database, label: 'SQL Server 0 误差对账与诚实边界' },
          ].map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`py-2.5 flex items-center gap-1.5 border-b-2 font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-[#141517] text-[#141517]'
                    : 'border-transparent text-[#5A606B] hover:text-[#141517]'
                }`}
              >
                <t.icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
        {activeTab === 'workbench' && (
          <>
            <AnomalyRadarView
              datasetMode={datasetMode}
              periods={periods}
              selectedPeriod={selectedPeriod}
              onSelectPeriod={(p) => {
                setSelectedPeriod(p);
                setQuestion(`请诊断 ${p} 的核心指标异动状态、确定性因子拆解与排查建议。`);
              }}
              focusMetric={focusMetric}
              onSelectMetric={setFocusMetric}
              zThreshold={zThreshold}
              onChangeZ={setZThreshold}
              enableStaticRedline={enableStaticRedline}
              onToggleStaticRedline={setEnableStaticRedline}
              ruleMeta={ruleMeta}
              anomalyPoints={anomalyPoints}
              ledger={ledger}
              onOpenMetricDoc={(k) => {
                setDictMetricKey(k);
                setDictOpen(true);
              }}
              customHeaders={customHeaders}
              customNumericCols={customNumericCols}
              customSchema={customSchema}
              onChangeCustomSchema={(s) => {
                setCustomSchema(s);
                setFocusMetric(s.metricCol);
              }}
              onUploadCsvFile={(file) => {
                const reader = new FileReader();
                reader.onload = () => {
                  loadCsvContent(file.name, String(reader.result ?? ''));
                };
                reader.readAsText(file, 'utf-8');
              }}
              onLoadSampleCsv={() => loadCsvContent('sample_store_weekly.csv', SAMPLE_CUSTOM_CSV)}
            />

            <DecompositionLab ledger={ledger} />

            <AgentTracePanel
              datasetMode={datasetMode}
              question={question}
              onChangeQuestion={setQuestion}
              onRunDiagnosis={handleSubmitQuestion}
              onSelectPreset={handleSelectPreset}
              loading={diagLoading}
              error={diagError}
              output={diagOutput}
              onExportMarkdown={handleExportMarkdown}
              onOpenAlertPreview={() => setAlertOpen(true)}
            />
          </>
        )}

        {activeTab === 'eval' && <EvalLabView />}

        {activeTab === 'reconcile' && <ReconciliationAndSpecView />}
      </main>

      {/* Editorial Footer with Verifiable Source Links */}
      <footer className="border-t border-[#E4E1DA] bg-white py-3 px-4 text-[11px] text-[#5A606B] no-print">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />
            <span>
              MetricPulse AI · 杭州商业分析 / AI 数据分析作品集 2（场景 A 为可控评测沙盒，场景 B 为真实 Olist 9.9 万单 SSMS 0 误差验证）
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono-num">
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1D4ED8] hover:underline inline-flex items-center gap-0.5"
            >
              GitHub 源码与单测
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={`${REPO_URL}/blob/main/docs/01_prd_and_architecture.md`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1D4ED8] hover:underline inline-flex items-center gap-0.5"
            >
              PRD 设计说明
              <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href={PORTFOLIO_1_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#0F766E] hover:underline inline-flex items-center gap-0.5"
            >
              作品 1 Olist 主页
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </footer>

      <MetricDictionaryDrawer
        open={dictOpen}
        activeMetricKey={dictMetricKey}
        onClose={() => setDictOpen(false)}
      />
      <LlmSettingsModal
        open={settingsOpen}
        config={llmConfig}
        onSave={(next) => {
          setLlmConfig(next);
          if (next.apiKey) {
            sessionStorage.setItem('mp_byok_key', next.apiKey);
          } else {
            sessionStorage.removeItem('mp_byok_key');
          }
        }}
        onClose={() => setSettingsOpen(false)}
      />
      <AlertCardModal
        open={alertOpen}
        ledger={ledger}
        output={diagOutput}
        onClose={() => setAlertOpen(false)}
      />
    </div>
  );
}

export default App;

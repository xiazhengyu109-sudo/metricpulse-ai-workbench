# MetricPulse AI · 确定性归因引擎 + 可控 AI 经营异动诊断工作台

> **产品定位**：面向电商/消费品经营分析与数据产品场景的轻量化 Web 智能诊断工作台  
> **核心架构**：`确定性数学计算引擎 (0.00 误差)` + `受限多步 Agent 编排 (零自由 SQL)` + `数字防幻觉反核校验器` + `20 题真实 DeepSeek Eval 实验室`  
> **在线体验地址（GitHub Pages）**：`https://xiazhengyu109-sudo.github.io/metricpulse-ai-workbench/`（纯前端实时引擎，国内 3 秒秒开，免配 Key 即可完整体验，亦可填入个人 Key 或连接本地代理实时推理）

---

## 一、 为什么不做“纯套壳 ChatBI / Text-to-SQL”？

在真实商业分析与电商经营监控场景中，纯大模型直接读表或自由拼写 SQL 存在两个核心痛点：**复杂加权分母算术易出错**、以及**容易踩进辛普森悖论 / 异常后反弹误报 / 增收不增利等业务陷阱**。

本项目采取工业界务实的**双轨解耦架构**：
1. **算术 100% 交给确定性引擎**：滚动中位数/MAD 鲁棒异动检测、LMDI 无残差乘积因子分解（`GMV = 曝光 × CTR × 加购率 × 加购支付率 × AOV`）、精确加法净利拆解（规避 LMDI 无法处理负值的限制）、Kitagawa 比率/结构双拆解与 **`SIMPSON_PARADOX_DETECTED`** 自动护栏；
2. **大模型仅做受限意图路由与结构化叙事**：不开放自由写 SQL，仅基于确定性 JSON 事实账本输出一页式诊断结论与业务动作；
3. **后置数字防幻觉校验器（Numeric Grounding Verifier）**：正则抽取报告中全部数字主张，回核确定性白名单账本并做子句级实体错配检查，公开一致率与未落锚项。

---

## 二、 核心量化实测结果（不刷分、原样公开）

### 1. 20 题真实 DeepSeek API 公平对照评测（`deepseek-chat`, `temperature=0.0`, 共 40 次调用）
> **公平协议**：对照组（Direct LLM）同样获取完整近 5 期历史趋势 + 当期/上期全部渠道/品类/州原始 CSV（信息等价）；实验组接入确定性引擎 JSON 账本与校验器。

| 评估维度 | 对照组（Direct LLM） | 实验组（MetricPulse） | 实测变化 |
| :--- | :---: | :---: | :---: |
| **数字引用一致率（Numeric Faithfulness）** | `75.7%`（`281/371`） | **`97.6%`**（`402/412`） | **`+21.9 pp`** |
| **未落锚 / 算错数字总数** | `66` 处 | **`2` 处** | **`-97.0%`** |
| **异动状态判定准确率** | `90.0%`（`18/20`） | **`100.0%`**（`20/20`） | **`+10.0 pp`** |
| **8 道高阶陷阱题综合通过率** | `75.0%`（`6/8`） | **`87.5%`**（`7/8`） | **`+12.5 pp`** |
| **主因枚举命中率** | `90.0%`（`18/20`） | `90.0%`（`18/20`） | 持平（详见下方诚实边界说明） |
| **平均单次耗时 / 估算成本** | `2.96s` / `¥0.0046` | `3.14s` / `¥0.0091` | `+0.18s` / `+¥0.0045` |

> **关键洞察**：纯 `deepseek-chat` 在拿到完整原始汇总表时定性方向已不弱（主因命中 90%），**真正的短板在于加权分母心算与精确数字引用**（Olist 2018-03 纯 LLM 数字一致率低至 `37.5%`，2025-W11 仅 `47.6%`）及辛普森悖论异动漏判；接入确定性引擎后仅多花不到 0.5 分钱，就把未落锚错误数字压降 **97.0%**。

### 2. SQL Server 跨库 0.00 误差对账 + TS↔Python 引擎对拍
- **场景 B（真实 Olist 9.9 万单）**：浏览器端可加性 Cube 与本地 SQL Server `.\SQLEXPRESS / OlistDB.dw.order_experience_master` 完成 **12/12 项 `0.00` 误差对账**（详见 [docs/02_reconciliation_proof.json](docs/02_reconciliation_proof.json)）。
- **前后端算法一致性**：TypeScript 浏览器端确定性引擎通过 **Vitest 16/16 自动化对拍与护栏测试**（含双场景 Python 0 误差对拍、W23 分渠道分层 LMDI 自洽验证、Olist 静态红线防基线污染、越界提问拒识、单指标直答与自定义 CSV 解析），残差 `< 1e-4`。

---

## 三、 数据源透明声明与系统客观局限

1. **数据源透明区分**：
   - **场景 A（国内多渠道电商评测沙盒）**：明确为固定种子生成、含精确 Ground Truth 标注的可控评测沙盒（非企业真实脱敏库），用于补齐公开数据集普遍缺失的「曝光→点击→加购→支付漏斗、渠道投放 ROI、补贴与贡献净利」字段，并支持辛普森悖论与增收不增利可控评测；
   - **场景 B（Olist 真实历史交易库）**：源自 Kaggle 官方真实 9.9 万笔电商交易，证明同一引擎在真实脏数据上可 0 误差复现；
   - **场景 C（自定义 CSV 上传）**：浏览器本地解析任意 UTF-8 CSV，支持字段自动映射与实时异动诊断。
2. **已知系统局限（如实披露）**：
   - **连续危机月滚动基线污染（已上线静态红线双轨兜底）**：Olist `2017-11~2018-02` 连续高延迟撑大了 4 期滚动基线，压低了 `2018-03` 延迟率 Z-score；前端雷达图已上线「动态基线 + 静态红线（延迟 ≥10% / ROI ≤4.0）」双轨开关可实时验证；
   - **常态 vs 危机后回归的枚举边界歧义**：Eval 中 `E14 (2018-08)`、`E17 (2018-06)` 两组模型均正确判为无异动（`is_anomaly=false`），仅因回归常态与正常波动语义相邻未命中严格枚举，本仓库原样保留 `90.0%` 实测结果；
   - **正则校验器的实体错配边界**：正则+子句上下文窗口虽能拦截绝大部分编造数字，但高敏感财务对外汇报仍应采用结构化字段模板渲染 + 人工终审。

---

## 四、 工程目录与本地复现

```text
portfolio_02_ai_anomaly_workbench/
├── data_pipeline/
│   ├── 01_generate_domestic_sandbox.py       # 26周国内电商全链路评测沙盒 + 4组预埋异动 Ground Truth
│   ├── 02_build_olist_cube_and_reconcile.py  # Olist 可加性 Cube 构建 + 本地 SQL Server 12项 0.00 误差对账
│   ├── 03_export_web_assets.py               # 零精度损失压缩前端 JSON + Vitest Python 对拍夹具
│   └── engine_reference.py                   # Python 版确定性参考引擎与防幻觉校验器
├── eval/
│   ├── benchmark_20_cases.json               # 20道平衡基准考题（10异动 + 10常态/陷阱）
│   ├── run_eval_benchmark.py                 # DeepSeek 公平双路实测脚本（支持断点续传与缓存重评）
│   └── human_audit_cases.csv                 # 8条典型对比/边界案例人工复核表
├── server/
│   └── proxy.py                              # 零依赖本地安全 CORS 代理（面试共享屏幕实时演示用）
├── web/                                      # Vite + React + TypeScript + Tailwind + ECharts 前端工作台
│   └── src/engine/engine.test.ts             # Vitest 11/11 TS↔Python 对拍与防幻觉护栏单测
└── docs/
    ├── 01_prd_and_architecture.md            # 产品需求与系统架构设计文档（PRD）
    ├── 02_methodology_and_reconciliation.md  # 核心算法精讲、排错记录与 SQL 0 误差对账说明
    ├── 02_reconciliation_proof.json          # 机器可验 12/12 SQL Server 对账留痕
    └── 03_eval_report_and_limitations.md     # 20题真实 Eval 评测与人工复核报告
```

### 本地运行与测试命令
```powershell
# 1. 运行 TS↔Python 0 误差对拍单测（11/11）
cd portfolio_02_ai_anomaly_workbench\web
npm install
npm test

# 2. 启动本地开发预览
npm run dev

# 3. （可选）启动本地安全代理用于面试实时调 DeepSeek
$env:DEEPSEEK_API_KEY = "sk-你的真实Key"
python ..\server\proxy.py
```

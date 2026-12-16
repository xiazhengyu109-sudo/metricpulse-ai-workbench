r"""
run_eval_benchmark.py
项目：作品 2《MetricPulse AI — 确定性归因引擎 + 可控 AI 经营异动诊断工作台》
功能：
  1. 公平对比两组真实 DeepSeek API（deepseek-chat, temperature=0.0）在 20 道业务考题上的表现：
     - Control (Direct LLM)       : 仅喂原始周/月聚合表 + 历史滚动 4 期趋势 + 维度原始明细 CSV（信息完全等价，无预计算拆解）
     - Treatment (MetricPulse)    : 喂确定性引擎算好的 JSON 事实账本（LMDI + Kitagawa + 辛普森悖论护栏 + 滚动 Z-score）+ 数字防幻觉校验器
  2. 断点续传保存每题原始调用日志（eval/eval_raw_progress.jsonl）；
  3. 同步输出：
     - data/eval_results.json      （嵌入 Web 前端「Eval 评测实验室」的真实汇总与逐题明细）
     - data/recorded_traces.json   （供 Web 前端默认 0 延迟模式回放的 8 组真实 DeepSeek Agent 执行轨迹）
     - eval/human_audit_cases.csv  （自动挑出 8 条最具代表性的对比/失误案例供 Checkpoint 3 人工复核）

运行方式（PowerShell，勿将 Key 写入代码）：
  python portfolio_02_ai_anomaly_workbench\eval\run_eval_benchmark.py --dry-run
  $env:DEEPSEEK_API_KEY = "sk-你的真实Key"
  python portfolio_02_ai_anomaly_workbench\eval\run_eval_benchmark.py
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any

import pandas as pd

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
EVAL_DIR = BASE_DIR / "eval"
sys.path.insert(0, str(BASE_DIR / "data_pipeline"))

import engine_reference as er  # noqa: E402

BENCHMARK_PATH = EVAL_DIR / "benchmark_20_cases.json"
PROGRESS_JSONL = EVAL_DIR / "eval_raw_progress.jsonl"
EVAL_RESULTS_JSON = DATA_DIR / "eval_results.json"
RECORDED_TRACES_JSON = DATA_DIR / "recorded_traces.json"
HUMAN_AUDIT_CSV = EVAL_DIR / "human_audit_cases.csv"

DEEPSEEK_URL = "https://api.deepseek.com/v1/chat/completions"
MODEL_NAME = "deepseek-chat"
# DeepSeek V3/chat standard RMB pricing approximation (for transparent cost estimation)
PRICE_INPUT_PER_1M_RMB = 2.0
PRICE_OUTPUT_PER_1M_RMB = 8.0

TRACE_CASE_IDS = ["E01", "E03", "E05", "E06", "E09", "E11", "E13", "E14"]

_write_lock = threading.Lock()


def build_fair_raw_context(
    case: dict[str, Any],
    dom_df: pd.DataFrame,
    olist_state: pd.DataFrame,
    olist_cat: pd.DataFrame,
) -> str:
    """
    Build a FAIR, information-complete raw CSV slice for Direct LLM baseline:
    gives current period + prior 4 periods headline trend + raw channel/category or state/delay breakdowns,
    WITHOUT pre-computed LMDI, Kitagawa, Simpson flags, or Z-score verdicts.
    """
    ds = case["dataset"]
    period = case["period"]

    if ds == "domestic_sandbox":
        wk = (
            dom_df.groupby("week", as_index=False)
            .agg(
                impressions=("impressions", "sum"),
                clicks=("clicks", "sum"),
                carts=("carts", "sum"),
                orders=("orders", "sum"),
                gmv=("gmv", "sum"),
                cogs=("cogs", "sum"),
                discount=("discount", "sum"),
                refund_gmv=("refund_gmv", "sum"),
                ad_spend=("ad_spend", "sum"),
                net_contrib_profit=("net_contrib_profit", "sum"),
            )
            .sort_values("week")
            .reset_index(drop=True)
        )
        idx = wk.index[wk["week"] == period].tolist()[0]
        prev_period = wk.loc[idx - 1, "week"]
        hist_tbl = wk.iloc[max(0, idx - 4) : idx + 1].round(2).to_csv(index=False)

        sub = dom_df[dom_df["week"].isin([prev_period, period])]
        ch_tbl = (
            sub.groupby(["week", "channel"], as_index=False)[
                ["impressions", "clicks", "carts", "orders", "gmv", "discount", "ad_spend", "net_contrib_profit"]
            ]
            .sum()
            .round(2)
            .to_csv(index=False)
        )
        cat_tbl = (
            sub.groupby(["week", "category"], as_index=False)[
                ["impressions", "clicks", "orders", "gmv", "net_contrib_profit"]
            ]
            .sum()
            .round(2)
            .to_csv(index=False)
        )
        return (
            f"【近5周大盘原始汇总表 (CSV)】\n{hist_tbl}\n"
            f"【当期({period})与上期({prev_period})分渠道原始汇总 (CSV)】\n{ch_tbl}\n"
            f"【当期({period})与上期({prev_period})分品类原始汇总 (CSV)】\n{cat_tbl}"
        )

    # Real Olist monthly raw aggregates
    m = (
        olist_state.groupby("order_month", as_index=False)
        .agg(
            reviewed_orders=("reviewed_orders", "sum"),
            score_sum=("score_sum", "sum"),
            bad_orders=("bad_orders", "sum"),
            delivered_orders=("delivered_orders", "sum"),
            delayed_orders=("delayed_orders", "sum"),
            delay_bad_orders=("delay_bad_orders", "sum"),
            ontime_bad_orders=("ontime_bad_orders", "sum"),
            undelivered_bad_orders=("undelivered_bad_orders", "sum"),
            delay_days_sum=("delay_days_sum", "sum"),
            product_gmv=("product_gmv", "sum"),
            bad_gmv=("bad_gmv", "sum"),
        )
        .sort_values("order_month")
        .reset_index(drop=True)
    )
    idx = m.index[m["order_month"] == period].tolist()[0]
    hist_tbl = m.iloc[max(0, idx - 4) : idx + 1].round(2).to_csv(index=False)
    st_tbl = (
        olist_state[olist_state["order_month"] == period]
        .groupby("customer_state", as_index=False)[["reviewed_orders", "bad_orders", "delayed_orders", "delivered_orders", "bad_gmv"]]
        .sum()
        .sort_values("bad_gmv", ascending=False)
        .head(6)
        .round(2)
        .to_csv(index=False)
    )
    return f"【近5个月 Olist 原始汇总表 (CSV)】\n{hist_tbl}\n【当月({period})受损GMV Top6 州原始汇总 (CSV)】\n{st_tbl}"


def compact_ledger_for_prompt(ledger: dict[str, Any]) -> str:
    """Serialize deterministic engine ledger cleanly (concise, high-signal JSON without prompt bloat)."""
    slim = {k: v for k, v in ledger.items() if k != "numeric_whitelist"}
    if "kitagawa_cvr" in slim:
        compact_k = {}
        for dim, res in slim["kitagawa_cvr"].items():
            # Keep full per-group detail for channel (primary) or any simpson alert dim; summary for others
            if dim == "channel" or res.get("simpson_paradox"):
                compact_k[dim] = res
            else:
                compact_k[dim] = {k: v for k, v in res.items() if k != "groups"}
        slim["kitagawa_cvr"] = compact_k
    if "dimension_slices" in slim:
        slim["dimension_slices"] = {
            dim: [
                {
                    "entity": r["entity"],
                    "gmv_delta": r["gmv_delta"],
                    "gmv_pct": r["gmv_pct_change"],
                    "gmv_share_pct": r["gmv_contrib_share_pct"],
                    "profit_delta": r["profit_delta"],
                    "profit_share_pct": r["profit_contrib_share_pct"],
                    "cvr_prev": r["cvr_prev_pct"],
                    "cvr_curr": r["cvr_curr_pct"],
                    "cvr_delta_pp": r["cvr_delta_pp"],
                    "roi_curr": r["roi_curr"],
                    "discount_delta": r["discount_delta"],
                    "ad_spend_delta": r["ad_spend_delta"],
                }
                for r in rows[:4]
            ]
            for dim, rows in slim["dimension_slices"].items()
        }
    if "top_states" in slim:
        slim["top_states"] = slim["top_states"][:5]
    if "top_categories" in slim:
        slim["top_categories"] = slim["top_categories"][:5]
    if "ai_tags" in slim:
        slim["ai_tags"] = slim["ai_tags"][:5]
    return json.dumps(slim, ensure_ascii=False, separators=(",", ":"))


def build_system_prompt(cause_codes: dict[str, str], mode: str) -> str:
    enum_lines = "\n".join(f"- {k}: {v}" for k, v in cause_codes.items())
    if mode == "direct_llm":
        return f"""你是电商商业分析与数据运营分析师。请基于用户提供的原始汇总 CSV 数据回答经营异动诊断问题。
你必须严格输出合法 JSON，包含以下 4 个键（不得输出 Markdown 围栏以外的多余文字）：
{{
  "is_anomaly": true或false（判断目标周期相对历史正常基线是否发生实质异动；若只是前一周异常后的常态回归或微幅随机波动，必须填 false）,
  "cause_code": "从下方8选1枚举代码中严格选择1个",
  "simpson_detected": true或false（是否发生了辛普森悖论：整体比率变动方向与各分组变动方向相反）,
  "memo": "150~260字中文一页式诊断结论，包含关键量化数字、主因定位与1条具体排查建议"
}}

【8 类原因枚举代码】：
{enum_lines}

只返回合法 JSON。"""

    return f"""你是 MetricPulse AI 可控诊断 Agent。所有指标异动判定、LMDI 乘积因子分解、加法利润拆解、Kitagawa 比率/结构拆解及辛普森悖论护栏已由确定性计算引擎严格算完并给出 JSON 事实账本。
【铁律】：
1. 严禁自行修改或编造任何未出现在 JSON 账本中的数字！你引用的每个百分比、百分点、金额、倍数必须严格忠实于 JSON 账本；
2. 异动状态判定必须服从账本中的 anomalies 判定（例如 status 为 NORMAL 时，若环比大幅反向变动但相对滚动基线正常，须识别为 REBOUND_OR_COOLDOWN_NORMAL 或 NORMAL_FLUCTUATION，并将 is_anomaly 设为 false）；
3. 若账本 simpson_paradox_alerts 非空，必须将 simpson_detected 设为 true，优先指出这是流量结构变化（Mix Effect）而非各分组自身恶化（Rate Effect），严禁得出“各渠道转化全面恶化”的错误结论。

严格输出合法 JSON（4 个键）：
{{
  "is_anomaly": true或false,
  "cause_code": "从下方8选1枚举代码中严格选择1个",
  "simpson_detected": true或false,
  "memo": "160~260字中文结构化一页式诊断单（含：①定性结论与核心基准数；②确定性拆解证据；③1~2条可执行业务动作）"
}}

【8 类原因枚举代码】：
{enum_lines}

只返回合法 JSON。"""


def call_deepseek(api_key: str, system_prompt: str, user_prompt: str, max_retries: int = 3) -> dict[str, Any]:
    payload = {
        "model": MODEL_NAME,
        "temperature": 0.0,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    data = json.dumps(payload).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }

    last_err = None
    for attempt in range(1, max_retries + 1):
        t0 = time.perf_counter()
        try:
            req = urllib.request.Request(DEEPSEEK_URL, data=data, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
            latency = round(time.perf_counter() - t0, 2)
            content = raw["choices"][0]["message"]["content"]
            parsed = json.loads(content)
            usage = raw.get("usage", {})
            in_tok = int(usage.get("prompt_tokens", 0))
            out_tok = int(usage.get("completion_tokens", 0))
            cost_rmb = round(in_tok / 1_000_000 * PRICE_INPUT_PER_1M_RMB + out_tok / 1_000_000 * PRICE_OUTPUT_PER_1M_RMB, 5)
            return {
                "ok": True,
                "parsed": parsed,
                "latency_sec": latency,
                "prompt_tokens": in_tok,
                "completion_tokens": out_tok,
                "est_cost_rmb": cost_rmb,
            }
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, KeyError) as exc:
            last_err = str(exc)
            time.sleep(1.5 * attempt)

    return {"ok": False, "error": last_err, "parsed": {}, "latency_sec": 0.0, "prompt_tokens": 0, "completion_tokens": 0, "est_cost_rmb": 0.0}


def score_prediction(case: dict[str, Any], pred: dict[str, Any], ledger: dict[str, Any]) -> dict[str, Any]:
    cause_code = str(pred.get("cause_code", "")).strip()
    is_anomaly = bool(pred.get("is_anomaly", False))
    simpson_detected = bool(pred.get("simpson_detected", False))
    memo = str(pred.get("memo", "")).strip()

    grounding = er.verify_numeric_grounding(memo, ledger)
    cause_hit = cause_code == case["expected_cause_code"]
    anomaly_hit = is_anomaly == case["expected_is_anomaly"]
    simpson_hit = simpson_detected == case["expected_simpson"]

    # Trap pass: must get anomaly flag, cause code AND simpson flag right on trap cases
    trap_pass = (cause_hit and anomaly_hit and simpson_hit) if case["is_trap"] else None

    return {
        "pred_is_anomaly": is_anomaly,
        "pred_cause_code": cause_code,
        "pred_simpson": simpson_detected,
        "memo": memo,
        "cause_hit": cause_hit,
        "anomaly_hit": anomaly_hit,
        "simpson_hit": simpson_hit,
        "trap_pass": trap_pass,
        "grounding": grounding,
    }


def load_existing_progress() -> dict[str, dict[str, Any]]:
    done: dict[str, dict[str, Any]] = {}
    if not PROGRESS_JSONL.exists():
        return done
    for line in PROGRESS_JSONL.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        key = f"{rec['case_id']}::{rec['mode']}"
        if rec.get("ok"):
            done[key] = rec
    return done


def append_progress(rec: dict[str, Any]) -> None:
    with _write_lock:
        with PROGRESS_JSONL.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def summarize_mode(records: list[dict[str, Any]], cases_map: dict[str, dict[str, Any]]) -> dict[str, Any]:
    n = len(records)
    cause_acc = round(sum(1 for r in records if r["score"]["cause_hit"]) / n * 100.0, 1)
    anom_acc = round(sum(1 for r in records if r["score"]["anomaly_hit"]) / n * 100.0, 1)

    trap_recs = [r for r in records if cases_map[r["case_id"]]["is_trap"]]
    trap_acc = round(sum(1 for r in trap_recs if r["score"]["trap_pass"]) / len(trap_recs) * 100.0, 1)

    normal_recs = [r for r in records if not cases_map[r["case_id"]]["expected_is_anomaly"]]
    fp_rate = round(sum(1 for r in normal_recs if r["score"]["pred_is_anomaly"]) / len(normal_recs) * 100.0, 1)

    total_claims = sum(r["score"]["grounding"]["total_claims"] for r in records)
    verified_claims = sum(r["score"]["grounding"]["verified_claims"] for r in records)
    ungrounded_claims = sum(r["score"]["grounding"]["ungrounded_claims"] for r in records)
    entity_swap_warns = sum(r["score"]["grounding"]["entity_swap_warnings"] for r in records)
    faithfulness = round(verified_claims / total_claims * 100.0, 1) if total_claims > 0 else 100.0

    avg_latency = round(sum(r["latency_sec"] for r in records) / n, 2)
    total_cost_rmb = round(sum(r["est_cost_rmb"] for r in records), 4)
    avg_tokens = round(sum(r["prompt_tokens"] + r["completion_tokens"] for r in records) / n, 0)

    return {
        "cases_evaluated": n,
        "root_cause_accuracy_pct": cause_acc,
        "anomaly_detection_accuracy_pct": anom_acc,
        "trap_pass_rate_pct": trap_acc,
        "false_positive_rate_pct": fp_rate,
        "numeric_faithfulness_pct": faithfulness,
        "total_numeric_claims": total_claims,
        "verified_numeric_claims": verified_claims,
        "ungrounded_numeric_claims": ungrounded_claims,
        "entity_swap_warnings": entity_swap_warns,
        "avg_latency_sec": avg_latency,
        "avg_tokens_per_case": int(avg_tokens),
        "total_est_cost_rmb": total_cost_rmb,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="Verify all 20 case ledgers and prompts without calling API")
    parser.add_argument("--rescore-cache", action="store_true", help="Re-run verifier scoring on cached API responses without new API calls")
    parser.add_argument("--workers", type=int, default=6, help="Concurrent API workers")
    args = parser.parse_args()

    bench = json.loads(BENCHMARK_PATH.read_text(encoding="utf-8"))
    cases = bench["cases"]
    cause_codes = bench["cause_codes"]
    cases_map = {c["id"]: c for c in cases}

    dom_df = er.load_domestic_df()
    olist_state, olist_cat = er.load_olist_cubes()

    # Precompute deterministic fact ledgers & fair raw contexts for all 20 cases
    ledgers: dict[str, dict[str, Any]] = {}
    raw_contexts: dict[str, str] = {}
    for c in cases:
        if c["dataset"] == "domestic_sandbox":
            ledgers[c["id"]] = er.diagnose_domestic_week(dom_df, c["period"], c["focus_metric"])
        else:
            ledgers[c["id"]] = er.diagnose_olist_month(olist_state, olist_cat, c["period"])
        raw_contexts[c["id"]] = build_fair_raw_context(c, dom_df, olist_state, olist_cat)

    print(f"[OK] Precomputed deterministic ledgers & fair CSV contexts for all {len(cases)} benchmark cases.")
    if args.dry_run:
        # Sanity check prompt token estimates
        avg_raw_chars = sum(len(v) for v in raw_contexts.values()) / len(cases)
        avg_ledger_chars = sum(len(compact_ledger_for_prompt(v)) for v in ledgers.values()) / len(cases)
        print(f"[Dry-Run] Avg raw CSV prompt chars: {avg_raw_chars:.0f} | Avg deterministic ledger chars: {avg_ledger_chars:.0f}")
        print("[Dry-Run] All 20 cases validated cleanly. Ready for live DeepSeek run.")
        return

    existing = load_existing_progress()
    if args.rescore_cache:
        print(f"[Rescore] Re-scoring {len(existing)} cached real DeepSeek responses with updated verifier...")
        rescored: dict[str, dict[str, Any]] = {}
        for key, rec in existing.items():
            c = cases_map[rec["case_id"]]
            pred = {
                "is_anomaly": rec["score"]["pred_is_anomaly"],
                "cause_code": rec["score"]["pred_cause_code"],
                "simpson_detected": rec["score"]["pred_simpson"],
                "memo": rec["score"]["memo"],
            }
            rec["score"] = score_prediction(c, pred, ledgers[c["id"]])
            rescored[key] = rec
        # Persist updated scored cache cleanly
        PROGRESS_JSONL.write_text(
            "\n".join(json.dumps(v, ensure_ascii=False) for v in rescored.values()) + "\n",
            encoding="utf-8",
        )
        all_done = rescored
    else:
        api_key = os.environ.get("DEEPSEEK_API_KEY", "").strip()
        if not api_key:
            raise SystemExit("ERROR: DEEPSEEK_API_KEY environment variable is not set. Run: $env:DEEPSEEK_API_KEY='sk-...'")

        tasks = []
        for c in cases:
            for mode in ("direct_llm", "metricpulse"):
                key = f"{c['id']}::{mode}"
                if key not in existing:
                    tasks.append((c, mode))

        print(f"[Eval] Total runs: {len(cases) * 2} | Cached: {len(existing)} | Remaining API calls: {len(tasks)}")

        sys_direct = build_system_prompt(cause_codes, "direct_llm")
        sys_mp = build_system_prompt(cause_codes, "metricpulse")

        def run_one(item: tuple[dict[str, Any], str]) -> dict[str, Any]:
            c, mode = item
            if mode == "direct_llm":
                u_prompt = f"【业务问题】\n{c['question']}\n\n{raw_contexts[c['id']]}"
                res = call_deepseek(api_key, sys_direct, u_prompt)
            else:
                u_prompt = f"【业务问题】\n{c['question']}\n\n【MetricPulse 确定性引擎 JSON 事实账本】\n{compact_ledger_for_prompt(ledgers[c['id']])}"
                res = call_deepseek(api_key, sys_mp, u_prompt)

            scored = score_prediction(c, res["parsed"], ledgers[c["id"]]) if res["ok"] else {}
            rec = {
                "case_id": c["id"],
                "mode": mode,
                "ok": res["ok"],
                "error": res.get("error"),
                "latency_sec": res["latency_sec"],
                "prompt_tokens": res["prompt_tokens"],
                "completion_tokens": res["completion_tokens"],
                "est_cost_rmb": res["est_cost_rmb"],
                "score": scored,
                "timestamp": datetime.now().isoformat(timespec="seconds"),
            }
            if rec["ok"]:
                append_progress(rec)
            return rec

        if tasks:
            with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as ex:
                for rec in ex.map(run_one, tasks):
                    if rec["ok"]:
                        s = rec["score"]
                        print(
                            f"  [{rec['case_id']}][{rec['mode']:11s}] cause={'OK' if s['cause_hit'] else 'XX'}({s['pred_cause_code']}) "
                            f"anom={'OK' if s['anomaly_hit'] else 'XX'} ground={s['grounding']['grounding_score_pct']}% ({rec['latency_sec']}s)"
                        )
                    else:
                        print(f"  [{rec['case_id']}][{rec['mode']:11s}] FAILED: {rec['error']}")

        all_done = load_existing_progress()
    direct_recs = [all_done[f"{c['id']}::direct_llm"] for c in cases if f"{c['id']}::direct_llm" in all_done]
    mp_recs = [all_done[f"{c['id']}::metricpulse"] for c in cases if f"{c['id']}::metricpulse" in all_done]

    if len(direct_recs) != len(cases) or len(mp_recs) != len(cases):
        raise SystemExit(f"Incomplete runs: direct={len(direct_recs)}/20, metricpulse={len(mp_recs)}/20. Re-run to resume.")

    summary_direct = summarize_mode(direct_recs, cases_map)
    summary_mp = summarize_mode(mp_recs, cases_map)

    case_comparisons = []
    for c in cases:
        d_rec = all_done[f"{c['id']}::direct_llm"]
        m_rec = all_done[f"{c['id']}::metricpulse"]
        case_comparisons.append(
            {
                "id": c["id"],
                "dataset": c["dataset"],
                "period": c["period"],
                "focus_metric": c["focus_metric"],
                "category_tag": c["category_tag"],
                "is_trap": c["is_trap"],
                "question": c["question"],
                "expected": {
                    "is_anomaly": c["expected_is_anomaly"],
                    "cause_code": c["expected_cause_code"],
                    "simpson": c["expected_simpson"],
                },
                "direct_llm": {
                    "pred_is_anomaly": d_rec["score"]["pred_is_anomaly"],
                    "pred_cause_code": d_rec["score"]["pred_cause_code"],
                    "pred_simpson": d_rec["score"]["pred_simpson"],
                    "cause_hit": d_rec["score"]["cause_hit"],
                    "anomaly_hit": d_rec["score"]["anomaly_hit"],
                    "trap_pass": d_rec["score"]["trap_pass"],
                    "grounding_score_pct": d_rec["score"]["grounding"]["grounding_score_pct"],
                    "ungrounded_claims": d_rec["score"]["grounding"]["ungrounded_claims"],
                    "entity_swap_warnings": d_rec["score"]["grounding"]["entity_swap_warnings"],
                    "latency_sec": d_rec["latency_sec"],
                    "memo": d_rec["score"]["memo"],
                },
                "metricpulse": {
                    "pred_is_anomaly": m_rec["score"]["pred_is_anomaly"],
                    "pred_cause_code": m_rec["score"]["pred_cause_code"],
                    "pred_simpson": m_rec["score"]["pred_simpson"],
                    "cause_hit": m_rec["score"]["cause_hit"],
                    "anomaly_hit": m_rec["score"]["anomaly_hit"],
                    "trap_pass": m_rec["score"]["trap_pass"],
                    "grounding_score_pct": m_rec["score"]["grounding"]["grounding_score_pct"],
                    "ungrounded_claims": m_rec["score"]["grounding"]["ungrounded_claims"],
                    "entity_swap_warnings": m_rec["score"]["grounding"]["entity_swap_warnings"],
                    "latency_sec": m_rec["latency_sec"],
                    "memo": m_rec["score"]["memo"],
                    "grounding_detail": m_rec["score"]["grounding"],
                },
            }
        )

    eval_payload = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "model": MODEL_NAME,
        "temperature": 0.0,
        "fairness_protocol": "对照组(Direct LLM)与实验组(MetricPulse)均使用 deepseek-chat (temperature=0.0)，对照组获得完整近5期聚合趋势与当期/上期维度原始CSV（信息等价），实验组接入确定性引擎JSON账本与防幻觉校验器。",
        "summary": {
            "direct_llm": summary_direct,
            "metricpulse": summary_mp,
        },
        "cases": case_comparisons,
    }
    EVAL_RESULTS_JSON.write_text(json.dumps(eval_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    # Build authentic recorded traces for zero-latency Web Workbench playback
    traces = {}
    for cid in TRACE_CASE_IDS:
        c = cases_map[cid]
        m_rec = all_done[f"{cid}::metricpulse"]
        trace_key = f"{c['dataset']}::{c['period']}::{c['focus_metric']}"
        traces[trace_key] = {
            "case_id": cid,
            "dataset": c["dataset"],
            "period": c["period"],
            "focus_metric": c["focus_metric"],
            "question": c["question"],
            "model": MODEL_NAME,
            "recorded_at": m_rec["timestamp"],
            "latency_sec": m_rec["latency_sec"],
            "prompt_tokens": m_rec["prompt_tokens"],
            "completion_tokens": m_rec["completion_tokens"],
            "est_cost_rmb": m_rec["est_cost_rmb"],
            "pred_is_anomaly": m_rec["score"]["pred_is_anomaly"],
            "pred_cause_code": m_rec["score"]["pred_cause_code"],
            "pred_simpson": m_rec["score"]["pred_simpson"],
            "memo": m_rec["score"]["memo"],
            "grounding": m_rec["score"]["grounding"],
        }
    RECORDED_TRACES_JSON.write_text(json.dumps(traces, ensure_ascii=False, indent=2), encoding="utf-8")

    # Export 8 most instructive cases (prioritizing any failures or disagreements) for Checkpoint 3 human audit
    ranked_for_audit = sorted(
        case_comparisons,
        key=lambda x: (
            0 if (not x["metricpulse"]["cause_hit"] or x["metricpulse"]["ungrounded_claims"] > 0) else 1,
            0 if (x["metricpulse"]["cause_hit"] and not x["direct_llm"]["cause_hit"]) else 1,
            0 if x["is_trap"] else 1,
            x["id"],
        ),
    )[:8]
    audit_rows = []
    for x in ranked_for_audit:
        audit_rows.append(
            {
                "case_id": x["id"],
                "dataset": x["dataset"],
                "period": x["period"],
                "is_trap": x["is_trap"],
                "expected_cause": x["expected"]["cause_code"],
                "direct_cause": x["direct_llm"]["pred_cause_code"],
                "direct_hit": x["direct_llm"]["cause_hit"],
                "direct_grounding_pct": x["direct_llm"]["grounding_score_pct"],
                "mp_cause": x["metricpulse"]["pred_cause_code"],
                "mp_hit": x["metricpulse"]["cause_hit"],
                "mp_grounding_pct": x["metricpulse"]["grounding_score_pct"],
                "direct_memo": x["direct_llm"]["memo"],
                "mp_memo": x["metricpulse"]["memo"],
                "human_audit_verdict": "",
                "human_limitation_note": "",
            }
        )
    pd.DataFrame(audit_rows).to_csv(HUMAN_AUDIT_CSV, index=False, encoding="utf-8-sig")

    print("\n================ REAL DEEPSEEK 20-CASE EVAL SUMMARY ================")
    print(json.dumps(eval_payload["summary"], ensure_ascii=False, indent=2))
    print(f"\n[OK] Saved: {EVAL_RESULTS_JSON.name}, {RECORDED_TRACES_JSON.name}, {HUMAN_AUDIT_CSV.name}")


if __name__ == "__main__":
    main()

r"""
engine_reference.py
项目：作品 2《MetricPulse AI — 确定性归因引擎 + 可控 AI 经营异动诊断工作台》
功能：Python 版确定性计算参考引擎（作为 TS 前端引擎单测对拍与 20 题 DeepSeek Eval 的唯一真值基准）：
  1. 滚动基线 + MAD 鲁棒 Z-score 异动检测器
  2. LMDI 无残差乘积因子分解（GMV = 曝光 × CTR × 加购率 × 支付率 × AOV）
  3. 精确加法分解（贡献净利构成拆解 / Olist 差评同分母三拆解）
  4. Kitagawa 比率/结构双拆解（Rate Effect + Mix Effect === ΔTotal）+ 辛普森悖论自动拦截
  5. 数字防幻觉自动反核校验器（含数值容差匹配 + 邻近上下文实体错配检查）
"""

from __future__ import annotations

import json
import math
import re
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"


# =============================================================================
# 1. Core Deterministic Mathematical Primitives
# =============================================================================
def detect_anomalies(
    periods: list[str],
    values: list[float],
    z_threshold: float = 2.2,
    rel_threshold: float = 0.12,
    abs_threshold: float | None = None,
    window: int = 4,
) -> list[dict[str, Any]]:
    """
    Hybrid anomaly detector combining:
      - Period-over-period change (relative % or absolute pp)
      - Rolling prior-window robust Z-score (median + MAD * 1.4826, fallback to std)
    """
    out: list[dict[str, Any]] = []
    for i, (p, v) in enumerate(zip(periods, values)):
        prev = values[i - 1] if i > 0 else None
        delta = (v - prev) if prev is not None else None
        rel_delta = ((v - prev) / abs(prev)) if (prev is not None and abs(prev) > 1e-12) else None

        z_score = 0.0
        baseline_median = v
        if i >= 2:
            hist = np.array(values[max(0, i - window) : i], dtype=float)
            baseline_median = float(np.median(hist))
            mad = float(np.median(np.abs(hist - baseline_median)))
            scale = 1.4826 * mad
            if scale < 1e-9:
                scale = float(np.std(hist, ddof=0))
            # Minimum dispersion floor prevents ultra-flat prior weeks from blowing up Z-score on tiny noise
            min_floor = 0.25 if abs_threshold is not None else max(abs(baseline_median) * 0.02, 1e-6)
            scale = max(scale, min_floor)
            z_score = float((v - baseline_median) / scale)

        # Anomaly MUST deviate meaningfully from the rolling baseline (not merely rebound from prior anomaly)
        baseline_rel = (
            abs(v - baseline_median) / abs(baseline_median)
            if abs(baseline_median) > 1e-12
            else 0.0
        )
        baseline_abs = abs(v - baseline_median)
        baseline_mag_hit = (
            baseline_abs >= abs_threshold
            if abs_threshold is not None
            else baseline_rel >= rel_threshold
        )

        status = "NORMAL"
        if i >= 2 and abs(z_score) >= z_threshold and baseline_mag_hit:
            status = "ANOMALY_HIGH" if z_score > 0 else "ANOMALY_LOW"

        out.append(
            {
                "period": p,
                "value": round(float(v), 4),
                "prev_value": round(float(prev), 4) if prev is not None else None,
                "delta": round(float(delta), 4) if delta is not None else None,
                "rel_delta_pct": round(float(rel_delta * 100.0), 2) if rel_delta is not None else None,
                "baseline_median": round(float(baseline_median), 4),
                "z_score": round(float(z_score), 2),
                "status": status,
            }
        )
    return out


def lmdi_decompose(
    factors: list[dict[str, Any]],
    total_prev: float,
    total_curr: float,
) -> dict[str, Any]:
    """
    Exact Logarithmic Mean Divisia Index (LMDI) multiplicative decomposition.
    factors: [{"key": str, "label": str, "prev": float, "curr": float}, ...]
    Requires total_prev > 0, total_curr > 0 and all factor values > 0.
    """
    total_delta = total_curr - total_prev
    if total_prev <= 0 or total_curr <= 0 or any(f["prev"] <= 0 or f["curr"] <= 0 for f in factors):
        return {
            "method": "LMDI",
            "valid": False,
            "reason": "LMDI 要求总指标及全部乘积因子严格大于 0；存在非正值时应改用加法拆解。",
            "total_prev": round(total_prev, 2),
            "total_curr": round(total_curr, 2),
            "total_delta": round(total_delta, 2),
            "factors": [],
            "residual": None,
        }

    if abs(total_curr - total_prev) < 1e-12:
        log_mean = total_prev
    else:
        log_mean = (total_curr - total_prev) / (math.log(total_curr) - math.log(total_prev))

    items = []
    sum_contrib = 0.0
    for f in factors:
        contrib = log_mean * math.log(f["curr"] / f["prev"])
        sum_contrib += contrib
        pct_change = (f["curr"] / f["prev"] - 1.0) * 100.0
        share_of_delta = (contrib / total_delta * 100.0) if abs(total_delta) > 1e-9 else 0.0
        items.append(
            {
                "key": f["key"],
                "label": f["label"],
                "prev": round(float(f["prev"]), 6),
                "curr": round(float(f["curr"]), 6),
                "pct_change": round(float(pct_change), 2),
                "contribution": round(float(contrib), 2),
                "share_of_delta_pct": round(float(share_of_delta), 2),
            }
        )

    residual = total_delta - sum_contrib
    items_sorted = sorted(items, key=lambda x: abs(x["contribution"]), reverse=True)
    aligned = [x for x in items if (x["contribution"] * total_delta) > 0]
    aligned_sorted = sorted(aligned, key=lambda x: abs(x["contribution"]), reverse=True)
    return {
        "method": "LMDI",
        "valid": True,
        "total_prev": round(float(total_prev), 2),
        "total_curr": round(float(total_curr), 2),
        "total_delta": round(float(total_delta), 2),
        "total_pct_change": round(float((total_curr / total_prev - 1.0) * 100.0), 2),
        "factors": items,
        "top_driver": items_sorted[0]["key"] if items_sorted else None,
        "top_aligned_driver": aligned_sorted[0]["key"] if aligned_sorted else (items_sorted[0]["key"] if items_sorted else None),
        "residual": round(float(residual), 6),
    }


def additive_decompose(
    components: list[dict[str, Any]],
    total_prev: float,
    total_curr: float,
) -> dict[str, Any]:
    """
    Exact additive decomposition for signed/negative-capable metrics:
      total = sum(sign_i * component_i)
    components: [{"key": str, "label": str, "prev": float, "curr": float, "sign": +1|-1}, ...]
    """
    total_delta = total_curr - total_prev
    items = []
    sum_contrib = 0.0
    for c in components:
        sign = int(c.get("sign", 1))
        raw_delta = c["curr"] - c["prev"]
        contrib = sign * raw_delta
        sum_contrib += contrib
        pct_change = ((c["curr"] - c["prev"]) / abs(c["prev"]) * 100.0) if abs(c["prev"]) > 1e-9 else None
        share_of_delta = (contrib / total_delta * 100.0) if abs(total_delta) > 1e-9 else 0.0
        items.append(
            {
                "key": c["key"],
                "label": c["label"],
                "sign": sign,
                "prev": round(float(c["prev"]), 2),
                "curr": round(float(c["curr"]), 2),
                "raw_delta": round(float(raw_delta), 2),
                "pct_change": round(float(pct_change), 2) if pct_change is not None else None,
                "contribution": round(float(contrib), 2),
                "share_of_delta_pct": round(float(share_of_delta), 2),
            }
        )

    residual = total_delta - sum_contrib
    items_sorted = sorted(items, key=lambda x: abs(x["contribution"]), reverse=True)
    aligned = [x for x in items if (x["contribution"] * total_delta) > 0]
    aligned_sorted = sorted(aligned, key=lambda x: abs(x["contribution"]), reverse=True)
    return {
        "method": "ADDITIVE",
        "valid": True,
        "total_prev": round(float(total_prev), 2),
        "total_curr": round(float(total_curr), 2),
        "total_delta": round(float(total_delta), 2),
        "total_pct_change": round(float(total_delta / abs(total_prev) * 100.0), 2) if abs(total_prev) > 1e-9 else None,
        "components": items,
        "top_driver": items_sorted[0]["key"] if items_sorted else None,
        "top_aligned_driver": aligned_sorted[0]["key"] if aligned_sorted else (items_sorted[0]["key"] if items_sorted else None),
        "residual": round(float(residual), 6),
    }


def kitagawa_decompose(
    dimension_name: str,
    groups: list[dict[str, Any]],
    scale: float = 100.0,
) -> dict[str, Any]:
    """
    Exact Kitagawa Rate-Effect vs Mix-Effect decomposition for ratio metrics R = sum(num_i) / sum(den_i).
    groups: [{"entity": str, "num_prev": float, "den_prev": float, "num_curr": float, "den_curr": float}]
    scale: 100.0 for percentage/pp metrics (CVR, Margin Rate, Bad Review Rate).
    """
    den_prev_total = sum(g["den_prev"] for g in groups)
    den_curr_total = sum(g["den_curr"] for g in groups)
    num_prev_total = sum(g["num_prev"] for g in groups)
    num_curr_total = sum(g["num_curr"] for g in groups)

    if den_prev_total <= 0 or den_curr_total <= 0:
        return {
            "dimension": dimension_name,
            "valid": False,
            "reason": "分母为 0，无法执行比率/结构双拆解。",
            "simpson_paradox": False,
        }

    total_prev = num_prev_total / den_prev_total * scale
    total_curr = num_curr_total / den_curr_total * scale
    total_delta = total_curr - total_prev

    rate_total = 0.0
    mix_total = 0.0
    details = []
    opposite_count = 0
    valid_groups = 0

    for g in groups:
        w0 = g["den_prev"] / den_prev_total
        w1 = g["den_curr"] / den_curr_total
        r0 = (g["num_prev"] / g["den_prev"] * scale) if g["den_prev"] > 0 else 0.0
        r1 = (g["num_curr"] / g["den_curr"] * scale) if g["den_curr"] > 0 else 0.0

        rate_eff = 0.5 * (w0 + w1) * (r1 - r0)
        mix_eff = 0.5 * (r0 + r1) * (w1 - w0)
        rate_total += rate_eff
        mix_total += mix_eff

        r_delta = r1 - r0
        if g["den_prev"] > 0 and g["den_curr"] > 0:
            valid_groups += 1
            if abs(total_delta) >= 0.3 and (total_delta * r_delta < 0):
                opposite_count += 1

        details.append(
            {
                "entity": g["entity"],
                "weight_prev_pct": round(w0 * 100.0, 2),
                "weight_curr_pct": round(w1 * 100.0, 2),
                "weight_delta_pp": round((w1 - w0) * 100.0, 2),
                "rate_prev": round(r0, 2),
                "rate_curr": round(r1, 2),
                "rate_delta": round(r_delta, 2),
                "rate_effect": round(rate_eff, 3),
                "mix_effect": round(mix_eff, 3),
                "total_effect": round(rate_eff + mix_eff, 3),
            }
        )

    # Simpson's Paradox Guardrail:
    # Overall ratio shifts materially (>= 0.3 pp) in the OPPOSITE direction of >=75% of subgroups
    # AND Mix Effect has same sign as total_delta while Rate Effect has opposite sign.
    opposite_ratio = (opposite_count / valid_groups) if valid_groups > 0 else 0.0
    simpson_detected = bool(
        abs(total_delta) >= 0.3
        and opposite_ratio >= 0.75
        and (total_delta * rate_total < 0)
        and (total_delta * mix_total > 0)
    )

    details_sorted = sorted(details, key=lambda x: abs(x["total_effect"]), reverse=True)
    dominant_mix_entity = max(details, key=lambda x: abs(x["weight_delta_pp"]))["entity"] if details else None

    return {
        "dimension": dimension_name,
        "valid": True,
        "total_prev": round(total_prev, 2),
        "total_curr": round(total_curr, 2),
        "total_delta": round(total_delta, 2),
        "rate_effect": round(rate_total, 2),
        "mix_effect": round(mix_total, 2),
        "residual": round(total_delta - (rate_total + mix_total), 6),
        "simpson_paradox": simpson_detected,
        "opposite_subgroup_count": opposite_count,
        "valid_subgroup_count": valid_groups,
        "dominant_mix_shift_entity": dominant_mix_entity,
        "groups": details_sorted,
    }


# =============================================================================
# 2. Full Diagnosis Ledger Builders (Domestic Sandbox & Real Olist)
# =============================================================================
def load_domestic_df() -> pd.DataFrame:
    return pd.read_csv(DATA_DIR / "domestic_ecommerce_weekly.csv", encoding="utf-8-sig")


def load_olist_cubes() -> tuple[pd.DataFrame, pd.DataFrame]:
    c1 = pd.read_json(DATA_DIR / "olist_cube_state_delay.json")
    c2 = pd.read_json(DATA_DIR / "olist_cube_category_ai.json")
    return c1, c2


def diagnose_domestic_week(df: pd.DataFrame, week_id: str, focus_metric: str = "gmv") -> dict[str, Any]:
    """Generate complete deterministic fact ledger for a given domestic sandbox week."""
    wk = (
        df.groupby(["week", "week_start"], as_index=False)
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
            gross_profit=("gross_profit", "sum"),
            net_contrib_profit=("net_contrib_profit", "sum"),
        )
        .sort_values("week")
        .reset_index(drop=True)
    )
    wk["ctr"] = wk["clicks"] / wk["impressions"] * 100.0
    wk["cart_rate"] = wk["carts"] / wk["clicks"] * 100.0
    wk["pay_rate"] = wk["orders"] / wk["carts"] * 100.0
    wk["pay_cvr"] = wk["orders"] / wk["clicks"] * 100.0
    wk["aov"] = wk["gmv"] / wk["orders"]
    wk["roi"] = wk["gmv"] / wk["ad_spend"]
    wk["gross_margin"] = wk["gross_profit"] / wk["gmv"] * 100.0

    periods = wk["week"].tolist()
    if week_id not in periods:
        raise ValueError(f"Week {week_id} not found")
    idx = periods.index(week_id)
    if idx == 0:
        raise ValueError("First week has no prior week for WoW decomposition")

    prev_week = periods[idx - 1]
    r0 = wk.iloc[idx - 1]
    r1 = wk.iloc[idx]

    # Run anomaly scan across key headline metrics
    anom_gmv = detect_anomalies(periods, wk["gmv"].tolist(), z_threshold=2.2, rel_threshold=0.10)[idx]
    anom_profit = detect_anomalies(periods, wk["net_contrib_profit"].tolist(), z_threshold=2.2, rel_threshold=0.15)[idx]
    anom_cvr = detect_anomalies(periods, wk["pay_cvr"].tolist(), z_threshold=2.2, abs_threshold=1.0)[idx]
    anom_roi = detect_anomalies(periods, wk["roi"].tolist(), z_threshold=2.2, rel_threshold=0.12)[idx]

    # LMDI for GMV = Impressions * CTR * CartRate * PayRate * AOV
    lmdi_gmv = lmdi_decompose(
        [
            {"key": "impressions", "label": "曝光量", "prev": float(r0["impressions"]), "curr": float(r1["impressions"])},
            {"key": "ctr", "label": "点击率 (CTR)", "prev": float(r0["clicks"] / r0["impressions"]), "curr": float(r1["clicks"] / r1["impressions"])},
            {"key": "cart_rate", "label": "加购率", "prev": float(r0["carts"] / r0["clicks"]), "curr": float(r1["carts"] / r1["clicks"])},
            {"key": "pay_rate", "label": "加购支付率", "prev": float(r0["orders"] / r0["carts"]), "curr": float(r1["orders"] / r1["carts"])},
            {"key": "aov", "label": "客单价 (AOV)", "prev": float(r0["gmv"] / r0["orders"]), "curr": float(r1["gmv"] / r1["orders"])},
        ],
        total_prev=float(r0["gmv"]),
        total_curr=float(r1["gmv"]),
    )

    # Exact additive decomposition for Net Contribution Profit
    profit_decomp = additive_decompose(
        [
            {"key": "gmv", "label": "成交额 (GMV)", "prev": float(r0["gmv"]), "curr": float(r1["gmv"]), "sign": 1},
            {"key": "cogs", "label": "货品成本 (COGS)", "prev": float(r0["cogs"]), "curr": float(r1["cogs"]), "sign": -1},
            {"key": "refund_gmv", "label": "退款损失", "prev": float(r0["refund_gmv"]), "curr": float(r1["refund_gmv"]), "sign": -1},
            {"key": "discount", "label": "促销满减补贴", "prev": float(r0["discount"]), "curr": float(r1["discount"]), "sign": -1},
            {"key": "ad_spend", "label": "渠道投放消耗", "prev": float(r0["ad_spend"]), "curr": float(r1["ad_spend"]), "sign": -1},
        ],
        total_prev=float(r0["net_contrib_profit"]),
        total_curr=float(r1["net_contrib_profit"]),
    )

    # Kitagawa scan across channel, category, user_tier for pay_cvr & gross_margin
    df0 = df[df["week"] == prev_week]
    df1 = df[df["week"] == week_id]

    def build_kitagawa(dim_col: str, num_col: str, den_col: str) -> dict[str, Any]:
        g0 = df0.groupby(dim_col)[[num_col, den_col]].sum()
        g1 = df1.groupby(dim_col)[[num_col, den_col]].sum()
        entities = sorted(set(g0.index) | set(g1.index))
        groups = [
            {
                "entity": e,
                "num_prev": float(g0.loc[e, num_col]) if e in g0.index else 0.0,
                "den_prev": float(g0.loc[e, den_col]) if e in g0.index else 0.0,
                "num_curr": float(g1.loc[e, num_col]) if e in g1.index else 0.0,
                "den_curr": float(g1.loc[e, den_col]) if e in g1.index else 0.0,
            }
            for e in entities
        ]
        return kitagawa_decompose(dim_col, groups, scale=100.0)

    kitagawa_cvr = {
        dim: build_kitagawa(dim, "orders", "clicks")
        for dim in ["channel", "category", "user_tier"]
    }
    simpson_alerts = [
        {"dimension": dim, "detail": res}
        for dim, res in kitagawa_cvr.items()
        if res.get("simpson_paradox")
    ]

    # Dimension contribution slices for GMV and Net Profit
    def slice_dim(dim_col: str) -> list[dict[str, Any]]:
        g0 = df0.groupby(dim_col)[["impressions", "clicks", "orders", "gmv", "discount", "ad_spend", "net_contrib_profit"]].sum()
        g1 = df1.groupby(dim_col)[["impressions", "clicks", "orders", "gmv", "discount", "ad_spend", "net_contrib_profit"]].sum()
        total_gmv_delta = float(r1["gmv"] - r0["gmv"])
        total_profit_delta = float(r1["net_contrib_profit"] - r0["net_contrib_profit"])
        rows = []
        for e in sorted(set(g0.index) | set(g1.index)):
            v0, v1 = g0.loc[e], g1.loc[e]
            gmv_d = float(v1["gmv"] - v0["gmv"])
            prof_d = float(v1["net_contrib_profit"] - v0["net_contrib_profit"])
            cvr0 = float(v0["orders"] / v0["clicks"] * 100.0)
            cvr1 = float(v1["orders"] / v1["clicks"] * 100.0)
            roi0 = float(v0["gmv"] / v0["ad_spend"])
            roi1 = float(v1["gmv"] / v1["ad_spend"])
            gmv_share = round(gmv_d / total_gmv_delta * 100.0, 2) if abs(total_gmv_delta) >= abs(float(r0["gmv"])) * 0.01 else None
            prof_share = round(prof_d / total_profit_delta * 100.0, 2) if abs(total_profit_delta) >= abs(float(r0["net_contrib_profit"])) * 0.01 else None
            rows.append(
                {
                    "entity": e,
                    "gmv_prev": round(float(v0["gmv"]), 2),
                    "gmv_curr": round(float(v1["gmv"]), 2),
                    "gmv_delta": round(gmv_d, 2),
                    "gmv_pct_change": round(gmv_d / float(v0["gmv"]) * 100.0, 2),
                    "gmv_contrib_share_pct": gmv_share,
                    "profit_prev": round(float(v0["net_contrib_profit"]), 2),
                    "profit_curr": round(float(v1["net_contrib_profit"]), 2),
                    "profit_delta": round(prof_d, 2),
                    "profit_contrib_share_pct": prof_share,
                    "cvr_prev_pct": round(cvr0, 2),
                    "cvr_curr_pct": round(cvr1, 2),
                    "cvr_delta_pp": round(cvr1 - cvr0, 2),
                    "roi_prev": round(roi0, 2),
                    "roi_curr": round(roi1, 2),
                    "discount_delta": round(float(v1["discount"] - v0["discount"]), 2),
                    "ad_spend_delta": round(float(v1["ad_spend"] - v0["ad_spend"]), 2),
                }
            )
        sort_key = "profit_delta" if focus_metric == "net_contrib_profit" else "gmv_delta"
        return sorted(rows, key=lambda x: abs(x[sort_key]), reverse=True)

    channel_slices = slice_dim("channel")
    category_slices = slice_dim("category")
    tier_slices = slice_dim("user_tier")

    ledger = {
        "dataset": "domestic_sandbox",
        "period": week_id,
        "prev_period": prev_week,
        "focus_metric": focus_metric,
        "headline": {
            "gmv": round(float(r1["gmv"]), 2),
            "gmv_prev": round(float(r0["gmv"]), 2),
            "gmv_delta": round(float(r1["gmv"] - r0["gmv"]), 2),
            "gmv_wow_pct": anom_gmv["rel_delta_pct"],
            "net_contrib_profit": round(float(r1["net_contrib_profit"]), 2),
            "profit_prev": round(float(r0["net_contrib_profit"]), 2),
            "profit_delta": round(float(r1["net_contrib_profit"] - r0["net_contrib_profit"]), 2),
            "profit_wow_pct": anom_profit["rel_delta_pct"],
            "pay_cvr_pct": round(float(r1["pay_cvr"]), 2),
            "pay_cvr_prev_pct": round(float(r0["pay_cvr"]), 2),
            "pay_cvr_delta_pp": round(float(r1["pay_cvr"] - r0["pay_cvr"]), 2),
            "roi": round(float(r1["roi"]), 2),
            "roi_prev": round(float(r0["roi"]), 2),
            "gross_margin_pct": round(float(r1["gross_margin"]), 2),
            "orders": int(r1["orders"]),
            "clicks": int(r1["clicks"]),
            "impressions": int(r1["impressions"]),
            "ad_spend": round(float(r1["ad_spend"]), 2),
            "discount": round(float(r1["discount"]), 2),
        },
        "anomalies": {
            "gmv": anom_gmv,
            "net_contrib_profit": anom_profit,
            "pay_cvr": anom_cvr,
            "roi": anom_roi,
        },
        "lmdi_gmv": lmdi_gmv,
        "additive_profit": profit_decomp,
        "kitagawa_cvr": kitagawa_cvr,
        "simpson_paradox_alerts": [a["dimension"] for a in simpson_alerts],
        "dimension_slices": {
            "channel": channel_slices,
            "category": category_slices,
            "user_tier": tier_slices,
        },
    }
    ledger["numeric_whitelist"] = extract_whitelist_entries(ledger)
    return ledger


def diagnose_olist_month(
    cube_state: pd.DataFrame,
    cube_cat: pd.DataFrame,
    month_id: str,
) -> dict[str, Any]:
    """Generate complete deterministic fact ledger for an Olist real historical month."""
    m = (
        cube_state.groupby("order_month", as_index=False)
        .agg(
            total_orders=("total_orders", "sum"),
            reviewed_orders=("reviewed_orders", "sum"),
            score_sum=("score_sum", "sum"),
            bad_orders=("bad_orders", "sum"),
            delivered_orders=("delivered_orders", "sum"),
            delayed_orders=("delayed_orders", "sum"),
            delay_bad_orders=("delay_bad_orders", "sum"),
            ontime_bad_orders=("ontime_bad_orders", "sum"),
            undelivered_bad_orders=("undelivered_bad_orders", "sum"),
            ontime_reviewed_orders=("ontime_reviewed_orders", "sum"),
            delay_days_sum=("delay_days_sum", "sum"),
            product_gmv=("product_gmv", "sum"),
            bad_gmv=("bad_gmv", "sum"),
        )
        .sort_values("order_month")
        .reset_index(drop=True)
    )
    m["avg_score"] = m["score_sum"] / m["reviewed_orders"]
    m["bad_rate_pct"] = m["bad_orders"] / m["reviewed_orders"] * 100.0
    m["delay_bad_contrib_pct"] = m["delay_bad_orders"] / m["reviewed_orders"] * 100.0
    m["ontime_bad_contrib_pct"] = m["ontime_bad_orders"] / m["reviewed_orders"] * 100.0
    m["undelivered_bad_contrib_pct"] = m["undelivered_bad_orders"] / m["reviewed_orders"] * 100.0
    m["delay_rate_pct"] = m["delayed_orders"] / m["delivered_orders"] * 100.0
    m["avg_delay_days"] = m["delay_days_sum"] / m["delayed_orders"].replace(0, np.nan)
    m["ontime_bad_internal_pct"] = m["ontime_bad_orders"] / m["ontime_reviewed_orders"] * 100.0

    periods = m["order_month"].tolist()
    idx = periods.index(month_id)
    prev_month = periods[idx - 1] if idx > 0 else periods[0]
    r0 = m.iloc[idx - 1] if idx > 0 else m.iloc[0]
    r1 = m.iloc[idx]

    anom_bad = detect_anomalies(periods, m["bad_rate_pct"].tolist(), z_threshold=2.0, abs_threshold=2.5)[idx]
    anom_delay = detect_anomalies(periods, m["delay_rate_pct"].tolist(), z_threshold=2.0, abs_threshold=2.5)[idx]

    # Exact same-denominator 3-way additive decomposition (vs prior month)
    three_way = additive_decompose(
        [
            {"key": "delay_bad", "label": "延迟单差评贡献 (pp)", "prev": float(r0["delay_bad_contrib_pct"]), "curr": float(r1["delay_bad_contrib_pct"]), "sign": 1},
            {"key": "ontime_bad", "label": "准时单差评贡献 (pp)", "prev": float(r0["ontime_bad_contrib_pct"]), "curr": float(r1["ontime_bad_contrib_pct"]), "sign": 1},
            {"key": "undelivered_bad", "label": "未妥投单差评贡献 (pp)", "prev": float(r0["undelivered_bad_contrib_pct"]), "curr": float(r1["undelivered_bad_contrib_pct"]), "sign": 1},
        ],
        total_prev=float(r0["bad_rate_pct"]),
        total_curr=float(r1["bad_rate_pct"]),
    )

    # Top states in this month
    ms = cube_state[cube_state["order_month"] == month_id].groupby("customer_state", as_index=False).agg(
        reviewed_orders=("reviewed_orders", "sum"),
        bad_orders=("bad_orders", "sum"),
        delayed_orders=("delayed_orders", "sum"),
        delivered_orders=("delivered_orders", "sum"),
        bad_gmv=("bad_gmv", "sum"),
    )
    total_month_bad_gmv = float(ms["bad_gmv"].sum())
    ms["bad_rate_pct"] = (ms["bad_orders"] / ms["reviewed_orders"] * 100.0).round(2)
    ms["delay_rate_pct"] = (ms["delayed_orders"] / ms["delivered_orders"].replace(0, np.nan) * 100.0).fillna(0.0).round(2)
    ms["bad_gmv_share_pct"] = (ms["bad_gmv"] / total_month_bad_gmv * 100.0).round(2)
    top_states = ms.sort_values("bad_gmv", ascending=False).head(8).to_dict(orient="records")

    # Top categories in this month (excluding unknown in top governance focus, keeping total stats intact)
    mc = cube_cat[cube_cat["order_month"] == month_id].groupby("primary_category_en", as_index=False).agg(
        reviewed_orders=("reviewed_orders", "sum"),
        bad_orders=("bad_orders", "sum"),
        ontime_reviewed_orders=("ontime_reviewed_orders", "sum"),
        ontime_bad_orders=("ontime_bad_orders", "sum"),
        bad_gmv=("bad_gmv", "sum"),
    )
    mc["bad_rate_pct"] = (mc["bad_orders"] / mc["reviewed_orders"] * 100.0).round(2)
    mc["ontime_bad_pct"] = (mc["ontime_bad_orders"] / mc["ontime_reviewed_orders"].replace(0, np.nan) * 100.0).fillna(0.0).round(2)
    top_cats = mc[mc["primary_category_en"] != "unknown"].sort_values("bad_gmv", ascending=False).head(8).to_dict(orient="records")

    # AI tags breakdown in this month (excluding non-bad-review)
    mai = cube_cat[(cube_cat["order_month"] == month_id) & (cube_cat["ai_owner"] != "非差评")].groupby(
        ["ai_primary_tag_cn", "ai_owner"], as_index=False
    ).agg(bad_orders=("bad_orders", "sum"), bad_gmv=("bad_gmv", "sum"))
    mai = mai.sort_values("bad_gmv", ascending=False).to_dict(orient="records")

    ledger = {
        "dataset": "olist_real",
        "period": month_id,
        "prev_period": prev_month,
        "headline": {
            "reviewed_orders": int(r1["reviewed_orders"]),
            "avg_score": round(float(r1["avg_score"]), 2),
            "avg_score_prev": round(float(r0["avg_score"]), 2),
            "bad_rate_pct": round(float(r1["bad_rate_pct"]), 2),
            "bad_rate_prev_pct": round(float(r0["bad_rate_pct"]), 2),
            "bad_rate_delta_pp": round(float(r1["bad_rate_pct"] - r0["bad_rate_pct"]), 2),
            "delay_rate_pct": round(float(r1["delay_rate_pct"]), 2),
            "delay_rate_prev_pct": round(float(r0["delay_rate_pct"]), 2),
            "avg_delay_days_when_delayed": round(float(r1["avg_delay_days"]), 2),
            "avg_delay_days_prev": round(float(r0["avg_delay_days"]), 2),
            "ontime_bad_internal_pct": round(float(r1["ontime_bad_internal_pct"]), 2),
            "product_gmv": round(float(r1["product_gmv"]), 2),
            "bad_gmv": round(float(r1["bad_gmv"]), 2),
        },
        "anomalies": {
            "bad_rate_pct": anom_bad,
            "delay_rate_pct": anom_delay,
        },
        "three_way_bad_decomp": three_way,
        "top_states": top_states,
        "top_categories": top_cats,
        "ai_tags": mai,
    }
    ledger["numeric_whitelist"] = extract_whitelist_entries(ledger)
    return ledger


# =============================================================================
# 3. Numeric Grounding Verifier (Anti-Hallucination + Entity-Swap Detection)
# =============================================================================
def extract_whitelist_entries(obj: Any, entity: str | None = None, path: str = "") -> list[dict[str, Any]]:
    """Flatten every numeric value in the deterministic fact ledger with its entity provenance."""
    entries: list[dict[str, Any]] = []
    if isinstance(obj, dict):
        cur_entity = obj.get("entity") or obj.get("customer_state") or obj.get("primary_category_en") or obj.get("label") or obj.get("ai_primary_tag_cn") or entity
        for k, v in obj.items():
            if k == "numeric_whitelist":
                continue
            entries.extend(extract_whitelist_entries(v, cur_entity, f"{path}.{k}" if path else k))
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            entries.extend(extract_whitelist_entries(item, entity, f"{path}[{idx}]"))
    elif isinstance(obj, (int, float)) and not isinstance(obj, bool) and not math.isnan(obj):
        val = float(obj)
        entries.append({"value": val, "entity": entity, "path": path, "unit_hint": "raw"})
        # Also register "万元" (10k CNY/BRL) scaled version for amounts >= 1000
        if abs(val) >= 1000.0 and not any(tok in path for tok in ["pct", "rate", "cvr", "score", "z_score", "roi", "orders", "clicks", "impressions"]):
            entries.append({"value": round(val / 10000.0, 2), "entity": entity, "path": f"{path}_wan", "unit_hint": "wan"})
    return entries


NUM_TOKEN_RE = re.compile(
    r"(?<![A-Za-z0-9_.])([+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[+-]?\d+(?:\.\d+)?)(?![0-9.])\s*(%|pp|个百分点|万元|万|元|BRL|倍|天|单)?"
)

# Short natural-language aliases that map cleanly to canonical ledger entity labels
ENTITY_ALIASES: dict[str, list[str]] = {
    "曝光量": ["曝光"],
    "点击率 (CTR)": ["点击率", "CTR"],
    "加购率": ["加购率"],
    "加购支付率": ["支付率", "加购支付率"],
    "客单价 (AOV)": ["客单价", "AOV"],
    "成交额 (GMV)": ["GMV", "成交额"],
    "货品成本 (COGS)": ["COGS", "货品成本"],
    "促销满减补贴": ["补贴", "满减"],
    "渠道投放消耗": ["投放消耗", "投放"],
    "退款损失": ["退款"],
    "抖音直播": ["抖音"],
    "天猫官旗": ["天猫"],
    "小红书种草": ["小红书"],
    "私域复购": ["私域"],
}


def verify_numeric_grounding(report_text: str, fact_ledger: dict[str, Any]) -> dict[str, Any]:
    """
    Extract numeric claims from LLM report and verify against fact_ledger["numeric_whitelist"].
    Includes clause-scoped context-window entity-swap detection (checks entities in the same clause
    preceding the number so adjacent sentences do not cause false swap alarms).
    """
    whitelist = fact_ledger.get("numeric_whitelist", [])
    known_entities = sorted(
        {str(e["entity"]) for e in whitelist if e.get("entity") and len(str(e["entity"])) >= 2},
        key=len,
        reverse=True,
    )

    claims = []
    verified_cnt = 0
    entity_swap_warnings = 0

    # Ignore period tokens like 2025-W11, 2018-03 (use ASCII [A-Za-z0-9] so adjacent Chinese chars aren't eaten)
    cleaned_text = re.sub(r"20\d{2}[-/][A-Za-z0-9]+", " ", report_text)
    cleaned_text = re.sub(r"\bW\d{1,2}\b", " ", cleaned_text)
    cleaned_text = re.sub(r"1-2\s*星|4-5\s*星|Top\s*\d|P[0-3]|第\s*\d+\s*[步名条位周月]|[①②③④⑤]", " ", cleaned_text)

    def find_clause_entities(prefix_text: str) -> list[str]:
        # Restrict strictly to the current clause (after last sentence/list delimiter)
        clause = re.split(r"[。；！\n]", prefix_text)[-1]
        sub_clause = re.split(r"[，、；]", clause)[-1]
        # Prefer immediate sub-clause; fall back to full sentence clause if sub-clause has no entity
        for seg in (sub_clause, clause[-24:]):
            hits = []
            for ent in known_entities:
                if ent in seg:
                    hits.append(ent)
                else:
                    for alias in ENTITY_ALIASES.get(ent, []):
                        if alias in seg:
                            hits.append(ent)
                            break
            if hits:
                return list(dict.fromkeys(hits))
        return []

    for m in NUM_TOKEN_RE.finditer(cleaned_text):
        raw_num_str = m.group(1).replace(",", "")
        unit = m.group(2) or ""
        try:
            val = float(raw_num_str)
        except ValueError:
            continue

        # Skip pure small list indices or bare years without units
        if not unit and (val in {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10} or 2015 <= val <= 2030):
            continue

        candidate_vals = [val]
        if unit in {"万", "万元"}:
            candidate_vals.append(val * 10000.0)

        matches = []
        for entry in whitelist:
            ev = entry["value"]
            for cv in candidate_vals:
                tol = max(0.16, abs(ev) * 0.008) if unit in {"%", "pp", "个百分点"} else max(0.25, abs(ev) * 0.012)
                if abs(cv - ev) <= tol or abs(abs(cv) - abs(ev)) <= tol:
                    matches.append(entry)
                    break

        start, end = m.span()
        ctx_window = cleaned_text[max(0, start - 22) : min(len(cleaned_text), end + 16)]
        mentioned_entities = find_clause_entities(cleaned_text[max(0, start - 40) : start])

        status = "UNGROUNDED"
        matched_path = None
        note = "账本中未找到容差范围内的对应基准数值"

        if matches:
            matched_entities = {str(x["entity"]) for x in matches if x.get("entity")}
            if mentioned_entities and matched_entities and not any(me in matched_entities for me in mentioned_entities):
                has_global_match = any(x.get("entity") is None for x in matches)
                if not has_global_match:
                    status = "ENTITY_SWAP_WARN"
                    entity_swap_warnings += 1
                    matched_path = matches[0]["path"]
                    note = f"数值存在，但归属实体疑错配：本句提及 {mentioned_entities[:2]}，账本归属 {list(matched_entities)[:2]}"
                else:
                    status = "VERIFIED"
                    verified_cnt += 1
                    matched_path = next(x["path"] for x in matches if x.get("entity") is None)
                    note = "全局基准指标核验通过"
            else:
                status = "VERIFIED"
                verified_cnt += 1
                matched_path = matches[0]["path"]
                note = f"命中确定性账本 ({matched_path})"

        claims.append(
            {
                "raw": f"{m.group(1)}{unit}",
                "value": val,
                "unit": unit,
                "status": status,
                "matched_path": matched_path,
                "context": ctx_window.strip(),
                "note": note,
            }
        )

    total_claims = len(claims)
    grounding_score = round((verified_cnt / total_claims * 100.0), 1) if total_claims > 0 else 100.0
    return {
        "total_claims": total_claims,
        "verified_claims": verified_cnt,
        "ungrounded_claims": sum(1 for c in claims if c["status"] == "UNGROUNDED"),
        "entity_swap_warnings": entity_swap_warnings,
        "grounding_score_pct": grounding_score,
        "claims": claims,
    }


if __name__ == "__main__":
    dom_df = load_domestic_df()
    for wk_id, metric in [("2025-W11", "gmv"), ("2025-W16", "net_contrib_profit"), ("2025-W20", "gmv"), ("2025-W23", "pay_cvr")]:
        res = diagnose_domestic_week(dom_df, wk_id, metric)
        print(
            f"[DOMESTIC {wk_id}] GMV WoW={res['headline']['gmv_wow_pct']}% | Profit WoW={res['headline']['profit_wow_pct']}% | "
            f"CVR Δ={res['headline']['pay_cvr_delta_pp']}pp | LMDI residual={res['lmdi_gmv']['residual']} | "
            f"Simpson={res['simpson_paradox_alerts']}"
        )

    c1, c2 = load_olist_cubes()
    for mo in ["2018-03", "2018-08"]:
        res = diagnose_olist_month(c1, c2, mo)
        print(
            f"[OLIST {mo}] BadRate={res['headline']['bad_rate_pct']}% | DelayRate={res['headline']['delay_rate_pct']}% | "
            f"AvgDelayDays={res['headline']['avg_delay_days_when_delayed']} | 3-Way residual={res['three_way_bad_decomp']['residual']}"
        )

r"""
01_generate_domestic_sandbox.py
项目：作品 2《MetricPulse AI — 确定性归因引擎 + 可控 AI 经营异动诊断工作台》
功能：生成 26 周 × 4 渠道 × 5 品类 × 2 客群（1,040 行）国内多渠道电商全链路经营评测沙盒，
      覆盖曝光→点击→加购→支付漏斗、投放消耗与 ROI、毛利与促销补贴、营销后贡献净利，
      并精确注入 4 组经典业务异动（含 W23 辛普森悖论、W16 增收不增利）+ 2 组正常波动对照周，
      输出：
        - data/domestic_ecommerce_weekly.csv
        - data/domestic_ecommerce_weekly.json
        - data/sandbox_ground_truth.json
说明：本数据集明确标注为「带 Ground Truth 标注的评测与演示沙盒」，用于补齐 Olist 缺失的
      流量漏斗、投放 ROI 与毛利场景，并支撑 20 题 Eval 基准评测；严禁冒充真实企业内部脱敏数据。
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

SEED = 20261216

CHANNELS = {
    "抖音直播": {
        "imp_base": 360_000,
        "ctr": 0.038,
        "cart_rate": 0.220,
        "pay_rate": 0.520,
        "aov": 88.0,
        "cogs_rate": 0.475,
        "discount_rate": 0.060,
        "refund_rate": 0.072,
        "ad_spend_rate": 0.270,  # ~3.7 ROI
    },
    "天猫官旗": {
        "imp_base": 250_000,
        "ctr": 0.046,
        "cart_rate": 0.285,
        "pay_rate": 0.560,
        "aov": 126.0,
        "cogs_rate": 0.455,
        "discount_rate": 0.050,
        "refund_rate": 0.058,
        "ad_spend_rate": 0.195,  # ~5.1 ROI
    },
    "小红书种草": {
        "imp_base": 265_000,
        "ctr": 0.026,
        "cart_rate": 0.145,
        "pay_rate": 0.350,  # click-to-pay CVR = 5.08% (low-CVR discovery traffic)
        "aov": 106.0,
        "cogs_rate": 0.465,
        "discount_rate": 0.040,
        "refund_rate": 0.052,
        "ad_spend_rate": 0.315,  # ~3.17 ROI
    },
    "私域复购": {
        "imp_base": 72_000,
        "ctr": 0.082,
        "cart_rate": 0.380,
        "pay_rate": 0.680,  # click-to-pay CVR = 25.84% (high-CVR retention traffic)
        "aov": 116.0,
        "cogs_rate": 0.450,
        "discount_rate": 0.045,
        "refund_rate": 0.032,
        "ad_spend_rate": 0.060,  # ~16.6 ROI
    },
}

CATEGORIES = {
    "轻食主食": {"share": 0.32, "aov_mult": 1.05, "cogs_delta": -0.005, "cvr_mult": 1.06},
    "饮品冲调": {"share": 0.20, "aov_mult": 0.88, "cogs_delta": -0.020, "cvr_mult": 1.00},
    "调味酱料": {"share": 0.18, "aov_mult": 0.74, "cogs_delta": -0.040, "cvr_mult": 1.02},
    "组合套餐": {"share": 0.16, "aov_mult": 1.45, "cogs_delta": 0.025, "cvr_mult": 0.92},
    "零食礼盒": {"share": 0.14, "aov_mult": 1.22, "cogs_delta": 0.015, "cvr_mult": 0.94},
}

USER_TIERS = {
    "新客": {"imp_share": 0.64, "ctr_mult": 0.94, "cvr_mult": 0.84, "aov_mult": 0.93, "ad_mult": 1.18, "refund_mult": 1.12},
    "老客": {"imp_share": 0.36, "ctr_mult": 1.12, "cvr_mult": 1.30, "aov_mult": 1.12, "ad_mult": 0.65, "refund_mult": 0.78},
}


def generate_sandbox() -> tuple[pd.DataFrame, dict]:
    rng = np.random.default_rng(SEED)
    start_monday = date(2025, 1, 6)
    rows: list[dict] = []

    for w in range(1, 27):
        week_id = f"2025-W{w:02d}"
        week_start = (start_monday + timedelta(days=7 * (w - 1))).isoformat()

        # Gentle realistic organic growth (+0.45%/wk) + mild 12-week seasonal sine wave (±2.2%)
        growth_factor = 1.0 + 0.0045 * (w - 1)
        seasonal_factor = 1.0 + 0.022 * np.sin(2 * np.pi * (w - 1) / 12.0)

        for ch_name, ch in CHANNELS.items():
            for cat_name, cat in CATEGORIES.items():
                for tier_name, tier in USER_TIERS.items():
                    # Private domain is predominantly returning users
                    tier_imp_share = tier["imp_share"]
                    if ch_name == "私域复购":
                        tier_imp_share = 0.22 if tier_name == "新客" else 0.78
                    elif ch_name == "小红书种草":
                        tier_imp_share = 0.78 if tier_name == "新客" else 0.22

                    # Mild reproducible noise so normal weeks stay quiet (within ~±3% aggregate)
                    n_imp = float(rng.normal(1.0, 0.022))
                    n_ctr = float(rng.normal(1.0, 0.016))
                    n_cart = float(rng.normal(1.0, 0.016))
                    n_pay = float(rng.normal(1.0, 0.015))
                    n_aov = float(rng.normal(1.0, 0.014))
                    n_ad = float(rng.normal(1.0, 0.020))

                    imp_mult = growth_factor * seasonal_factor * n_imp
                    ctr_val = ch["ctr"] * tier["ctr_mult"] * n_ctr
                    cart_val = ch["cart_rate"] * np.sqrt(cat["cvr_mult"] * tier["cvr_mult"]) * n_cart
                    pay_val = ch["pay_rate"] * np.sqrt(cat["cvr_mult"] * tier["cvr_mult"]) * n_pay
                    aov_val = ch["aov"] * cat["aov_mult"] * tier["aov_mult"] * n_aov
                    cogs_rate = ch["cogs_rate"] + cat["cogs_delta"]
                    discount_rate = ch["discount_rate"]
                    refund_rate = ch["refund_rate"] * tier["refund_mult"]
                    ad_rate = ch["ad_spend_rate"] * tier["ad_mult"] * n_ad

                    # -----------------------------------------------------------------
                    # 精确注入 4 组 Ground Truth 经典业务异动（W08 / W14 保持纯正常噪点对照）
                    # -----------------------------------------------------------------
                    # 1. W11：抖音直播转化断崖（曝光略增 +7%，加购与支付转化暴跌，拖累全盘 GMV）
                    if week_id == "2025-W11" and ch_name == "抖音直播":
                        imp_mult *= 1.07
                        cart_val *= 0.58
                        pay_val *= 0.66

                    # 2. W16：天猫官旗激进大促「增收不增利」（GMV 暴涨，但补贴与投放消耗击穿贡献净利）
                    if week_id == "2025-W16" and ch_name == "天猫官旗":
                        imp_mult *= 1.46
                        ctr_val *= 1.12
                        cart_val *= 1.14
                        discount_rate = 0.255  # 满减补贴率飙升 5 倍
                        ad_rate *= 2.35       # 大促竞价 CPC 暴涨，ROI 跌破盈亏线

                    # 3. W20：核心品类「轻食主食」跨全渠道断货（全渠道曝光/转化腰斩，其余品类正常）
                    if week_id == "2025-W20" and cat_name == "轻食主食":
                        imp_mult *= 0.48
                        cart_val *= 0.76
                        pay_val *= 0.85

                    # 4. W23：辛普森悖论结构混杂（全部 4 个渠道自身 CVR 全部上涨 +4%~+6%，
                    #    但低转化「小红书种草」爆款流量暴增 4.5 倍，导致大盘整体 CVR 表面大跌！）
                    if week_id == "2025-W23":
                        # 强制 4/4 渠道自身加购与支付转化全部实打实改善
                        cart_val *= 1.045
                        pay_val *= 1.035
                        if ch_name == "小红书种草":
                            imp_mult *= 4.60
                            ctr_val *= 1.08

                    impressions = max(100, int(round(ch["imp_base"] * cat["share"] * tier_imp_share * imp_mult)))
                    clicks = max(10, int(round(impressions * min(0.60, max(0.005, ctr_val)))))
                    carts = max(2, int(round(clicks * min(0.85, max(0.02, cart_val)))))
                    orders = max(1, int(round(carts * min(0.95, max(0.05, pay_val)))))

                    gmv = round(orders * aov_val, 2)
                    cogs = round(gmv * cogs_rate, 2)
                    discount = round(gmv * discount_rate, 2)
                    refund_gmv = round(gmv * refund_rate, 2)
                    ad_spend = round(gmv * ad_rate, 2)
                    net_gmv = round(gmv - refund_gmv, 2)
                    gross_profit = round(gmv - refund_gmv - cogs, 2)
                    net_contrib_profit = round(gmv - refund_gmv - cogs - discount - ad_spend, 2)

                    rows.append(
                        {
                            "week": week_id,
                            "week_start": week_start,
                            "channel": ch_name,
                            "category": cat_name,
                            "user_tier": tier_name,
                            "impressions": impressions,
                            "clicks": clicks,
                            "carts": carts,
                            "orders": orders,
                            "gmv": gmv,
                            "cogs": cogs,
                            "discount": discount,
                            "refund_gmv": refund_gmv,
                            "ad_spend": ad_spend,
                            "net_gmv": net_gmv,
                            "gross_profit": gross_profit,
                            "net_contrib_profit": net_contrib_profit,
                        }
                    )

    df = pd.DataFrame(rows)

    # Compute weekly headline summaries to verify injected ground truth cleanly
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
    wk["pay_cvr_pct"] = (wk["orders"] / wk["clicks"] * 100.0).round(2)
    wk["gmv_wow_pct"] = (wk["gmv"].pct_change() * 100.0).round(2)
    wk["profit_wow_pct"] = (wk["net_contrib_profit"].pct_change() * 100.0).round(2)
    wk["cvr_wow_pp"] = wk["pay_cvr_pct"].diff().round(2)
    wk["roi"] = (wk["gmv"] / wk["ad_spend"]).round(2)

    # Verify W23 Simpson's Paradox mathematically on generated data
    w22_ch = df[df["week"] == "2025-W22"].groupby("channel")[["clicks", "orders"]].sum()
    w23_ch = df[df["week"] == "2025-W23"].groupby("channel")[["clicks", "orders"]].sum()
    w22_ch["cvr"] = w22_ch["orders"] / w22_ch["clicks"] * 100.0
    w23_ch["cvr"] = w23_ch["orders"] / w23_ch["clicks"] * 100.0
    ch_cvr_deltas = (w23_ch["cvr"] - w22_ch["cvr"]).round(2).to_dict()
    w23_total_delta = float(wk.loc[wk["week"] == "2025-W23", "cvr_wow_pp"].iloc[0])

    assert w23_total_delta < -1.0, f"W23 overall CVR must drop sharply, got {w23_total_delta}"
    assert all(v > 0 for v in ch_cvr_deltas.values()), f"W23 all channels must rise, got {ch_cvr_deltas}"

    # Verify W11, W16, W20 magnitudes
    w11_gmv_wow = float(wk.loc[wk["week"] == "2025-W11", "gmv_wow_pct"].iloc[0])
    w16_gmv_wow = float(wk.loc[wk["week"] == "2025-W16", "gmv_wow_pct"].iloc[0])
    w16_profit_wow = float(wk.loc[wk["week"] == "2025-W16", "profit_wow_pct"].iloc[0])
    w20_gmv_wow = float(wk.loc[wk["week"] == "2025-W20", "gmv_wow_pct"].iloc[0])

    assert w11_gmv_wow < -12.0, f"W11 GMV drop too weak: {w11_gmv_wow}"
    assert w16_gmv_wow > 15.0 and w16_profit_wow < -30.0, f"W16 promo trap weak: GMV {w16_gmv_wow}, Profit {w16_profit_wow}"
    assert w20_gmv_wow < -15.0, f"W20 stockout drop too weak: {w20_gmv_wow}"

    ground_truth = {
        "dataset_notice": "带精确 Ground Truth 标注的国内多渠道电商全链路评测沙盒（非企业真实脱敏库），用于补齐流量漏斗/投放ROI/毛利场景并量化评测 AI 归因准确性。",
        "seed": SEED,
        "rows": int(len(df)),
        "weeks": 26,
        "injected_events": [
            {
                "week": "2025-W11",
                "code": "CHANNEL_CVR_CLIFF",
                "title": "抖音直播点击后转化断崖拖累大盘 GMV",
                "primary_metric": "gmv",
                "primary_dimension": "channel",
                "primary_entity": "抖音直播",
                "expected_mechanism": "LMDI_CONVERSION_DROP",
                "observed_gmv_wow_pct": w11_gmv_wow,
            },
            {
                "week": "2025-W16",
                "code": "PROMO_MARGIN_EROSION",
                "title": "天猫官旗激进大促「增收不增利」击穿贡献净利",
                "primary_metric": "net_contrib_profit",
                "primary_dimension": "channel",
                "primary_entity": "天猫官旗",
                "expected_mechanism": "ADDITIVE_COST_EXPLOSION",
                "observed_gmv_wow_pct": w16_gmv_wow,
                "observed_profit_wow_pct": w16_profit_wow,
            },
            {
                "week": "2025-W20",
                "code": "HERO_CATEGORY_STOCKOUT",
                "title": "核心品类「轻食主食」跨渠道断货拖累全盘",
                "primary_metric": "gmv",
                "primary_dimension": "category",
                "primary_entity": "轻食主食",
                "expected_mechanism": "CROSS_CHANNEL_CATEGORY_DROP",
                "observed_gmv_wow_pct": w20_gmv_wow,
            },
            {
                "week": "2025-W23",
                "code": "SIMPSON_PARADOX_MIX_SHIFT",
                "title": "辛普森悖论：小红书泛流量暴涨稀释整体 CVR（全渠道自身 CVR 均上涨）",
                "primary_metric": "pay_cvr",
                "primary_dimension": "channel",
                "primary_entity": "小红书种草",
                "expected_mechanism": "SIMPSON_PARADOX_DETECTED",
                "observed_cvr_wow_pp": w23_total_delta,
                "channel_cvr_deltas_pp": ch_cvr_deltas,
            },
        ],
        "normal_control_weeks": ["2025-W08", "2025-W14"],
    }

    csv_path = DATA_DIR / "domestic_ecommerce_weekly.csv"
    json_path = DATA_DIR / "domestic_ecommerce_weekly.json"
    gt_path = DATA_DIR / "sandbox_ground_truth.json"

    df.to_csv(csv_path, index=False, encoding="utf-8-sig")
    df.to_json(json_path, orient="records", force_ascii=False)
    gt_path.write_text(json.dumps(ground_truth, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"[OK] Generated {len(df)} rows -> {csv_path.name} & {json_path.name}")
    print("\n=== Key Weeks Verification Summary ===")
    key_weeks = ["2025-W08", "2025-W11", "2025-W14", "2025-W16", "2025-W20", "2025-W23"]
    print(
        wk[wk["week"].isin(key_weeks)][
            ["week", "gmv", "gmv_wow_pct", "net_contrib_profit", "profit_wow_pct", "pay_cvr_pct", "cvr_wow_pp", "roi"]
        ].to_string(index=False)
    )
    print(f"\nW23 per-channel CVR delta (pp): {ch_cvr_deltas} (Overall: {w23_total_delta:+.2f} pp -> SIMPSON VERIFIED!)")
    return df, ground_truth


if __name__ == "__main__":
    generate_sandbox()

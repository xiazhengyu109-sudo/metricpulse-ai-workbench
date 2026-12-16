r"""
03_export_web_assets.py
功能：将零误差数据底座、Eval 评测结果、预置真实 DeepSeek 轨迹、SQL Server 对账证明
      以及 Python 参考引擎对拍夹具（供 Vitest 自动化校验 TS === Python 0 误差）
      打包压缩输出至 web/src/data/，保证 GitHub Pages 秒开且 0 精度损失。
"""

from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

import pandas as pd

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DOCS_DIR = BASE_DIR / "docs"
WEB_DATA_DIR = BASE_DIR / "web" / "src" / "data"
WEB_DATA_DIR.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(BASE_DIR / "data_pipeline"))
import engine_reference as er  # noqa: E402


def export_all() -> None:
    dom_df = er.load_domestic_df()
    c_state, c_cat = er.load_olist_cubes()

    # 1. Domestic sandbox compact weekly facts (1,040 rows)
    dom_out = WEB_DATA_DIR / "domestic_weekly.json"
    dom_df.to_json(dom_out, orient="records", force_ascii=False)

    # 2. Compact additive Olist rollups (5 tiny views, 0.00 precision loss vs full cubes!)
    olist_monthly = (
        c_state.groupby("order_month", as_index=False)
        .agg(
            total_orders=("total_orders", "sum"),
            reviewed_orders=("reviewed_orders", "sum"),
            score_sum=("score_sum", "sum"),
            bad_orders=("bad_orders", "sum"),
            delivered_orders=("delivered_orders", "sum"),
            delayed_orders=("delayed_orders", "sum"),
            ontime_orders=("ontime_orders", "sum"),
            undelivered_orders=("undelivered_orders", "sum"),
            delay_bad_orders=("delay_bad_orders", "sum"),
            ontime_bad_orders=("ontime_bad_orders", "sum"),
            undelivered_bad_orders=("undelivered_bad_orders", "sum"),
            ontime_reviewed_orders=("ontime_reviewed_orders", "sum"),
            delay_days_sum=("delay_days_sum", "sum"),
            product_gmv=("product_gmv", "sum"),
            bad_gmv=("bad_gmv", "sum"),
        )
        .sort_values("order_month")
    )
    for col in ["score_sum", "delay_days_sum", "product_gmv", "bad_gmv"]:
        olist_monthly[col] = olist_monthly[col].round(2)

    olist_month_state = (
        c_state.groupby(["order_month", "customer_state"], as_index=False)
        .agg(
            reviewed_orders=("reviewed_orders", "sum"),
            score_sum=("score_sum", "sum"),
            bad_orders=("bad_orders", "sum"),
            delivered_orders=("delivered_orders", "sum"),
            delayed_orders=("delayed_orders", "sum"),
            delay_bad_orders=("delay_bad_orders", "sum"),
            ontime_bad_orders=("ontime_bad_orders", "sum"),
            bad_gmv=("bad_gmv", "sum"),
            product_gmv=("product_gmv", "sum"),
        )
        .sort_values(["order_month", "customer_state"])
    )
    for col in ["score_sum", "product_gmv", "bad_gmv"]:
        olist_month_state[col] = olist_month_state[col].round(2)

    olist_month_cat = (
        c_cat.groupby(["order_month", "primary_category_en"], as_index=False)
        .agg(
            reviewed_orders=("reviewed_orders", "sum"),
            bad_orders=("bad_orders", "sum"),
            ontime_reviewed_orders=("ontime_reviewed_orders", "sum"),
            ontime_bad_orders=("ontime_bad_orders", "sum"),
            bad_gmv=("bad_gmv", "sum"),
        )
        .sort_values(["order_month", "bad_gmv"], ascending=[True, False])
    )
    olist_month_cat["bad_gmv"] = olist_month_cat["bad_gmv"].round(2)

    olist_month_ai = (
        c_cat[c_cat["ai_owner"] != "非差评"]
        .groupby(["order_month", "ai_primary_tag_cn", "ai_owner"], as_index=False)
        .agg(bad_orders=("bad_orders", "sum"), bad_gmv=("bad_gmv", "sum"))
        .sort_values(["order_month", "bad_gmv"], ascending=[True, False])
    )
    olist_month_ai["bad_gmv"] = olist_month_ai["bad_gmv"].round(2)

    olist_bundle = {
        "monthly": olist_monthly.to_dict(orient="records"),
        "by_state": olist_month_state.to_dict(orient="records"),
        "by_category": olist_month_cat.to_dict(orient="records"),
        "by_ai_tag": olist_month_ai.to_dict(orient="records"),
    }
    olist_out = WEB_DATA_DIR / "olist_compact.json"
    olist_out.write_text(json.dumps(olist_bundle, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # 3. Copy Eval results, Recorded traces, Reconciliation proof & Sandbox Ground Truth
    for src, dst_name in [
        (DATA_DIR / "eval_results.json", "eval_results.json"),
        (DATA_DIR / "recorded_traces.json", "recorded_traces.json"),
        (DATA_DIR / "sandbox_ground_truth.json", "sandbox_ground_truth.json"),
        (DOCS_DIR / "02_reconciliation_proof.json", "reconciliation_proof.json"),
    ]:
        shutil.copyfile(src, WEB_DATA_DIR / dst_name)

    # 4. Export Python Reference Parity Fixture for Vitest (TS engine MUST match Python to < 1e-4!)
    parity_fixture = {
        "domestic": {
            "2025-W08": er.diagnose_domestic_week(dom_df, "2025-W08", "gmv"),
            "2025-W11": er.diagnose_domestic_week(dom_df, "2025-W11", "gmv"),
            "2025-W16": er.diagnose_domestic_week(dom_df, "2025-W16", "net_contrib_profit"),
            "2025-W20": er.diagnose_domestic_week(dom_df, "2025-W20", "gmv"),
            "2025-W23": er.diagnose_domestic_week(dom_df, "2025-W23", "pay_cvr"),
        },
        "olist": {
            "2017-11": er.diagnose_olist_month(c_state, c_cat, "2017-11"),
            "2018-03": er.diagnose_olist_month(c_state, c_cat, "2018-03"),
            "2018-08": er.diagnose_olist_month(c_state, c_cat, "2018-08"),
        },
    }
    # Strip raw whitelist arrays from parity fixture to keep it lean
    for ds_map in parity_fixture.values():
        for ledger in ds_map.values():
            ledger.pop("numeric_whitelist", None)

    fixture_out = WEB_DATA_DIR / "python_parity_fixture.json"
    fixture_out.write_text(json.dumps(parity_fixture, ensure_ascii=False, indent=2), encoding="utf-8")

    print("[OK] Exported browser-optimized JSON assets to web/src/data/:")
    for p in sorted(WEB_DATA_DIR.glob("*.json")):
        print(f"  - {p.name:30s} {p.stat().st_size / 1024:7.1f} KB")


if __name__ == "__main__":
    export_all()

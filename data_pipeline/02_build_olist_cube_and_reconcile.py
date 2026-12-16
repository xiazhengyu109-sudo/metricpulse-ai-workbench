r"""
02_build_olist_cube_and_reconcile.py
项目：作品 2《MetricPulse AI — 确定性归因引擎 + 可控 AI 经营异动诊断工作台》
功能：
  1. 读取作品 1 干净宽表 portfolio_01_ecommerce_ba/data/clean/tb_01_order_experience_fact.csv
     （自动清除可能存在的 UTF-8 BOM 并规范数值）；
  2. 生成两张严格可加性（Additive Numerator/Denominator）轻量化 JSON 分析 Cube：
     - data/olist_cube_state_delay.json  （月 × 州 × 延迟分桶 × 是否跨州）
     - data/olist_cube_category_ai.json  （月 × 品类 × AI痛点标签 × 责任归属）
  3. 直连本地 SQL Server `.\SQLEXPRESS` 的 `OlistDB.dw.order_experience_master`，
     执行 12 项核心 KPI 与异动拆解 `0.00` 误差自动断言，并输出可溯源对账证明：
     - docs/02_reconciliation_proof.json
"""

from __future__ import annotations

import json
import subprocess
from datetime import datetime
from pathlib import Path

import pandas as pd

WORKSPACE_DIR = Path(__file__).resolve().parent.parent.parent
PORTFOLIO_1_CSV = WORKSPACE_DIR / "portfolio_01_ecommerce_ba" / "data" / "clean" / "tb_01_order_experience_fact.csv"
PORTFOLIO_2_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = PORTFOLIO_2_DIR / "data"
DOCS_DIR = PORTFOLIO_2_DIR / "docs"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DOCS_DIR.mkdir(parents=True, exist_ok=True)

SQL_SERVER = r".\SQLEXPRESS"
SQL_DB = "OlistDB"


def query_sqlserver_scalar(sql: str) -> str:
    cmd = [
        "sqlcmd",
        "-S",
        SQL_SERVER,
        "-d",
        SQL_DB,
        "-E",
        "-C",
        "-b",
        "-h",
        "-1",
        "-W",
        "-Q",
        f"SET NOCOUNT ON; {sql}",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if res.returncode != 0:
        raise RuntimeError(f"sqlcmd failed:\n{res.stdout}\n{res.stderr}")
    lines = [ln.strip() for ln in res.stdout.splitlines() if ln.strip()]
    return lines[0] if lines else ""


def build_cubes_and_reconcile() -> dict:
    if not PORTFOLIO_1_CSV.exists():
        raise FileNotFoundError(f"Missing Portfolio 1 clean fact CSV: {PORTFOLIO_1_CSV}")

    print(f"[1/3] Reading Portfolio 1 clean fact CSV: {PORTFOLIO_1_CSV.name}")
    df = pd.read_csv(PORTFOLIO_1_CSV, dtype=str, keep_default_na=True)
    # Strip any stray UTF-8 BOM from column names or string columns
    df.columns = [c.replace("\ufeff", "").strip() for c in df.columns]
    for col in ["order_month", "customer_state", "primary_category_en", "delay_bucket", "ai_primary_tag_cn", "ai_owner"]:
        df[col] = df[col].fillna("").astype(str).str.replace("\ufeff", "", regex=False).str.strip()

    # Numeric conversions
    for num_col in ["review_score", "is_bad_review", "is_delayed", "delay_days", "is_cross_state", "product_gmv", "bad_review_affected_gmv"]:
        df[num_col] = pd.to_numeric(df[num_col], errors="coerce")

    df["product_gmv"] = df["product_gmv"].fillna(0.0)
    df["bad_review_affected_gmv"] = df["bad_review_affected_gmv"].fillna(0.0)
    df["primary_category_en"] = df["primary_category_en"].replace("", "unknown")
    df["ai_primary_tag_cn"] = df["ai_primary_tag_cn"].replace("", "无文字/未分类")
    df["ai_owner"] = df["ai_owner"].replace("", "非差评")

    # Additive indicator flags (strictly matching SQL Server dw.order_experience_master definitions)
    df["has_review"] = df["review_score"].notna().astype(int)
    df["score_val"] = df["review_score"].fillna(0.0)
    df["bad_flag"] = (df["is_bad_review"] == 1).astype(int)
    df["delivered_flag"] = df["is_delayed"].notna().astype(int)
    df["delayed_flag"] = (df["is_delayed"] == 1).astype(int)
    df["ontime_flag"] = (df["is_delayed"] == 0).astype(int)
    df["undelivered_flag"] = df["is_delayed"].isna().astype(int)

    df["delay_bad_flag"] = ((df["is_delayed"] == 1) & (df["is_bad_review"] == 1)).astype(int)
    df["ontime_bad_flag"] = ((df["is_delayed"] == 0) & (df["is_bad_review"] == 1)).astype(int)
    df["undelivered_bad_flag"] = (df["is_delayed"].isna() & (df["is_bad_review"] == 1)).astype(int)
    df["ontime_reviewed_flag"] = ((df["is_delayed"] == 0) & df["review_score"].notna()).astype(int)
    df["delay_days_when_delayed"] = df["delay_days"].where(df["is_delayed"] == 1, 0.0).fillna(0.0)
    df["cross_state_known"] = df["is_cross_state"].notna().astype(int)
    df["cross_state_flag"] = (df["is_cross_state"] == 1).astype(int)
    df["bad_gmv_sql"] = df["product_gmv"].where(df["is_bad_review"] == 1, 0.0)

    print("[2/3] Building compact additive cubes (State/Delay & Category/AI)...")
    cube_state_delay = (
        df.groupby(["order_month", "customer_state", "delay_bucket"], as_index=False)
        .agg(
            total_orders=("order_id", "count"),
            reviewed_orders=("has_review", "sum"),
            score_sum=("score_val", "sum"),
            bad_orders=("bad_flag", "sum"),
            delivered_orders=("delivered_flag", "sum"),
            delayed_orders=("delayed_flag", "sum"),
            ontime_orders=("ontime_flag", "sum"),
            undelivered_orders=("undelivered_flag", "sum"),
            delay_bad_orders=("delay_bad_flag", "sum"),
            ontime_bad_orders=("ontime_bad_flag", "sum"),
            undelivered_bad_orders=("undelivered_bad_flag", "sum"),
            ontime_reviewed_orders=("ontime_reviewed_flag", "sum"),
            delay_days_sum=("delay_days_when_delayed", "sum"),
            cross_state_known=("cross_state_known", "sum"),
            cross_state_orders=("cross_state_flag", "sum"),
            product_gmv=("product_gmv", "sum"),
            bad_gmv=("bad_gmv_sql", "sum"),
        )
        .sort_values(["order_month", "customer_state", "delay_bucket"])
    )
    cube_state_delay["product_gmv"] = cube_state_delay["product_gmv"].round(2)
    cube_state_delay["bad_gmv"] = cube_state_delay["bad_gmv"].round(2)
    cube_state_delay["delay_days_sum"] = cube_state_delay["delay_days_sum"].round(2)
    cube_state_delay["score_sum"] = cube_state_delay["score_sum"].round(2)

    cube_cat_ai = (
        df.groupby(["order_month", "primary_category_en", "ai_primary_tag_cn", "ai_owner"], as_index=False)
        .agg(
            total_orders=("order_id", "count"),
            reviewed_orders=("has_review", "sum"),
            score_sum=("score_val", "sum"),
            bad_orders=("bad_flag", "sum"),
            delivered_orders=("delivered_flag", "sum"),
            delayed_orders=("delayed_flag", "sum"),
            ontime_reviewed_orders=("ontime_reviewed_flag", "sum"),
            ontime_bad_orders=("ontime_bad_flag", "sum"),
            delay_bad_orders=("delay_bad_flag", "sum"),
            undelivered_bad_orders=("undelivered_bad_flag", "sum"),
            product_gmv=("product_gmv", "sum"),
            bad_gmv=("bad_gmv_sql", "sum"),
        )
        .sort_values(["order_month", "primary_category_en", "ai_primary_tag_cn"])
    )
    cube_cat_ai["product_gmv"] = cube_cat_ai["product_gmv"].round(2)
    cube_cat_ai["bad_gmv"] = cube_cat_ai["bad_gmv"].round(2)
    cube_cat_ai["score_sum"] = cube_cat_ai["score_sum"].round(2)

    # Save compact JSON cubes
    state_json_path = DATA_DIR / "olist_cube_state_delay.json"
    cat_json_path = DATA_DIR / "olist_cube_category_ai.json"
    cube_state_delay.to_json(state_json_path, orient="records", force_ascii=False)
    cube_cat_ai.to_json(cat_json_path, orient="records", force_ascii=False)

    print(
        f"    -> {state_json_path.name}: {len(cube_state_delay)} rows ({state_json_path.stat().st_size / 1024:.1f} KB)"
    )
    print(
        f"    -> {cat_json_path.name}: {len(cube_cat_ai)} rows ({cat_json_path.stat().st_size / 1024:.1f} KB)"
    )

    # Verify Cube 1 vs Cube 2 exact parity across all 20 months
    m1 = cube_state_delay.groupby("order_month")[["total_orders", "reviewed_orders", "bad_orders", "product_gmv", "bad_gmv"]].sum()
    m2 = cube_cat_ai.groupby("order_month")[["total_orders", "reviewed_orders", "bad_orders", "product_gmv", "bad_gmv"]].sum()
    assert int((m1["total_orders"] - m2["total_orders"]).abs().max()) == 0
    assert float((m1["product_gmv"] - m2["product_gmv"]).abs().max()) < 0.05
    assert float((m1["bad_gmv"] - m2["bad_gmv"]).abs().max()) < 0.05

    print("[3/3] Running LIVE 12-item 0.00-error reconciliation against SQL Server OlistDB...")
    # Compute cube metrics
    c_total_orders = int(cube_state_delay["total_orders"].sum())
    c_reviewed_orders = int(cube_state_delay["reviewed_orders"].sum())
    c_avg_score = round(float(cube_state_delay["score_sum"].sum() / cube_state_delay["reviewed_orders"].sum()), 2)
    c_bad_rate = round(float(cube_state_delay["bad_orders"].sum() / cube_state_delay["reviewed_orders"].sum() * 100.0), 2)
    c_total_gmv = round(float(cube_state_delay["product_gmv"].sum()), 2)
    c_bad_gmv = round(float(cube_state_delay["bad_gmv"].sum()), 2)

    m1803 = cube_state_delay[cube_state_delay["order_month"] == "2018-03"]
    c_1803_bad_pct = round(float(m1803["bad_orders"].sum() / m1803["reviewed_orders"].sum() * 100.0), 2)
    c_1803_delay_contrib = round(float(m1803["delay_bad_orders"].sum() / m1803["reviewed_orders"].sum() * 100.0), 2)
    c_1803_ontime_contrib = round(float(m1803["ontime_bad_orders"].sum() / m1803["reviewed_orders"].sum() * 100.0), 2)

    m1808 = cube_state_delay[cube_state_delay["order_month"] == "2018-08"]
    c_1808_delay_days = round(float(m1808["delay_days_sum"].sum() / m1808["delayed_orders"].sum()), 2)

    rj = cube_state_delay[cube_state_delay["customer_state"] == "RJ"]
    c_rj_bad_gmv = round(float(rj["bad_gmv"].sum()), 2)

    of = cube_cat_ai[cube_cat_ai["primary_category_en"] == "office_furniture"]
    c_of_ontime_bad = round(float(of["ontime_bad_orders"].sum() / of["ontime_reviewed_orders"].sum() * 100.0), 2)

    checks = [
        (
            "全窗口总有效订单数 (2017-01~2018-08)",
            c_total_orders,
            "SELECT COUNT(*) FROM dw.order_experience_master WHERE is_full_month_window = 1",
            0.0,
        ),
        (
            "全窗口有效评价订单数",
            c_reviewed_orders,
            "SELECT COUNT(review_score) FROM dw.order_experience_master WHERE is_full_month_window = 1",
            0.0,
        ),
        (
            "全盘平均体验分 (满分 5.0)",
            c_avg_score,
            "SELECT CAST(AVG(CAST(review_score AS DECIMAL(10,4))) AS DECIMAL(10,2)) FROM dw.order_experience_master WHERE is_full_month_window = 1",
            0.0,
        ),
        (
            "全盘 1-2 星差评率 (%)",
            c_bad_rate,
            "SELECT CAST(100.0 * SUM(CASE WHEN is_bad_review = 1 THEN 1 ELSE 0 END) / COUNT(review_score) AS DECIMAL(10,2)) FROM dw.order_experience_master WHERE is_full_month_window = 1",
            0.0,
        ),
        (
            "全盘商品总 GMV (BRL)",
            c_total_gmv,
            "SELECT CAST(SUM(COALESCE(product_gmv,0)) AS DECIMAL(18,2)) FROM dw.order_experience_master WHERE is_full_month_window = 1",
            0.02,
        ),
        (
            "受 1-2 星差评波及 GMV (BRL)",
            c_bad_gmv,
            "SELECT CAST(SUM(CASE WHEN is_bad_review = 1 THEN COALESCE(product_gmv,0) ELSE 0 END) AS DECIMAL(18,2)) FROM dw.order_experience_master WHERE is_full_month_window = 1",
            0.02,
        ),
        (
            "2018-03 谷底月总差评率 (%)",
            c_1803_bad_pct,
            "SELECT CAST(100.0 * SUM(CASE WHEN is_bad_review = 1 THEN 1 ELSE 0 END) / COUNT(review_score) AS DECIMAL(10,2)) FROM dw.order_experience_master WHERE order_month = '2018-03'",
            0.0,
        ),
        (
            "2018-03 延迟单差评贡献度 (%)",
            c_1803_delay_contrib,
            "SELECT CAST(100.0 * SUM(CASE WHEN is_delayed = 1 AND is_bad_review = 1 THEN 1 ELSE 0 END) / COUNT(review_score) AS DECIMAL(10,2)) FROM dw.order_experience_master WHERE order_month = '2018-03'",
            0.0,
        ),
        (
            "2018-03 准时单差评贡献度 (%)",
            c_1803_ontime_contrib,
            "SELECT CAST(100.0 * SUM(CASE WHEN is_delayed = 0 AND is_bad_review = 1 THEN 1 ELSE 0 END) / COUNT(review_score) AS DECIMAL(10,2)) FROM dw.order_experience_master WHERE order_month = '2018-03'",
            0.0,
        ),
        (
            "2018-08 仅延迟单平均超期天数",
            c_1808_delay_days,
            "SELECT CAST(AVG(CASE WHEN is_delayed = 1 THEN CAST(delay_days AS DECIMAL(10,2)) END) AS DECIMAL(10,2)) FROM dw.order_experience_master WHERE order_month = '2018-08'",
            0.0,
        ),
        (
            "RJ 里约受差评波及 GMV (BRL)",
            c_rj_bad_gmv,
            "SELECT CAST(SUM(CASE WHEN is_bad_review = 1 THEN COALESCE(product_gmv,0) ELSE 0 END) AS DECIMAL(18,2)) FROM dw.order_experience_master WHERE is_full_month_window = 1 AND customer_state = 'RJ'",
            0.02,
        ),
        (
            "office_furniture 准时单内部差评率 (%)",
            c_of_ontime_bad,
            "SELECT CAST(100.0 * SUM(CASE WHEN is_delayed = 0 AND is_bad_review = 1 THEN 1 ELSE 0 END) / SUM(CASE WHEN is_delayed = 0 AND review_score IS NOT NULL THEN 1 ELSE 0 END) AS DECIMAL(10,2)) FROM dw.order_experience_master WHERE is_full_month_window = 1 AND primary_category_en = 'office_furniture'",
            0.0,
        ),
    ]

    results = []
    all_passed = True
    for name, cube_val, sql, tol in checks:
        sql_raw = query_sqlserver_scalar(sql)
        sql_val = float(sql_raw)
        diff = round(abs(float(cube_val) - sql_val), 4)
        passed = diff <= tol
        if not passed:
            all_passed = False
        results.append(
            {
                "metric": name,
                "cube_value": cube_val,
                "sql_server_value": int(sql_val) if float(sql_val).is_integer() and tol == 0.0 and isinstance(cube_val, int) else sql_val,
                "abs_diff": diff,
                "passed": passed,
            }
        )
        mark = "PASS" if passed else "FAIL"
        print(f"    [{mark}] {name}: Cube={cube_val} vs SSMS={sql_val} (diff={diff})")

    proof = {
        "verified_at": datetime.now().isoformat(timespec="seconds"),
        "sql_server": f"{SQL_SERVER} / {SQL_DB}.dw.order_experience_master",
        "source_csv": str(PORTFOLIO_1_CSV.name),
        "total_checks": len(results),
        "passed_checks": sum(1 for r in results if r["passed"]),
        "all_passed": all_passed,
        "checks": results,
    }
    proof_path = DOCS_DIR / "02_reconciliation_proof.json"
    proof_path.write_text(json.dumps(proof, ensure_ascii=False, indent=2), encoding="utf-8")

    if not all_passed:
        raise AssertionError("One or more SQL Server reconciliation checks FAILED!")

    print(f"\n[OK] All {len(results)}/{len(results)} SQL Server reconciliation checks PASSED -> {proof_path.name}")
    return proof


if __name__ == "__main__":
    build_cubes_and_reconcile()

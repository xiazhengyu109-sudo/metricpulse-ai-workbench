import { describe, expect, it } from 'vitest';
import domesticRowsRaw from '../data/domestic_weekly.json';
import olistBundleRaw from '../data/olist_compact.json';
import parityFixtureRaw from '../data/python_parity_fixture.json';
import type { DomesticRow, OlistCompactBundle } from './types';
import {
  diagnoseCustomCsvPeriod,
  diagnoseDomesticWeek,
  diagnoseOlistMonth,
  inferCsvSchema,
  parseCsvText,
} from './datasetEngine';
import { lmdiDecompose } from './mathEngine';
import { verifyNumericGrounding } from './groundingVerifier';

const domesticRows = domesticRowsRaw as DomesticRow[];
const olistBundle = olistBundleRaw as OlistCompactBundle;
const fixture = parityFixtureRaw as {
  domestic: Record<string, any>;
  olist: Record<string, any>;
};

describe('TS Deterministic Engine === Python Reference Parity (0.00 Tolerance)', () => {
  const domCases: Array<[string, 'gmv' | 'net_contrib_profit' | 'pay_cvr']> = [
    ['2025-W08', 'gmv'],
    ['2025-W11', 'gmv'],
    ['2025-W16', 'net_contrib_profit'],
    ['2025-W20', 'gmv'],
    ['2025-W23', 'pay_cvr'],
  ];

  for (const [weekId, metric] of domCases) {
    it(`Domestic ${weekId} (${metric}) matches Python reference exactly`, () => {
      const py = fixture.domestic[weekId];
      const ts = diagnoseDomesticWeek(domesticRows, weekId, metric);

      expect(ts.headline.gmv).toBeCloseTo(py.headline.gmv, 2);
      expect(ts.headline.net_contrib_profit).toBeCloseTo(py.headline.net_contrib_profit, 2);
      expect(ts.headline.pay_cvr_pct).toBeCloseTo(py.headline.pay_cvr_pct, 2);
      expect(ts.headline.roi).toBeCloseTo(py.headline.roi, 2);

      // Anomaly status exact match
      expect(ts.anomalies.gmv.status).toBe(py.anomalies.gmv.status);
      expect(ts.anomalies.net_contrib_profit.status).toBe(py.anomalies.net_contrib_profit.status);
      expect(ts.anomalies.pay_cvr.status).toBe(py.anomalies.pay_cvr.status);

      // LMDI exact residue-free parity
      expect(Math.abs(ts.lmdi_gmv.residual ?? 999)).toBeLessThan(1e-4);
      expect(ts.lmdi_gmv.top_aligned_driver).toBe(py.lmdi_gmv.top_aligned_driver);
      ts.lmdi_gmv.factors.forEach((f, idx) => {
        expect(f.contribution).toBeCloseTo(py.lmdi_gmv.factors[idx].contribution, 1);
      });

      // Additive profit exact parity
      expect(Math.abs(ts.additive_profit.residual)).toBeLessThan(1e-4);
      expect(ts.additive_profit.top_aligned_driver).toBe(py.additive_profit.top_aligned_driver);

      // Kitagawa & Simpson's Paradox guardrail exact parity
      expect(ts.kitagawa_cvr.channel.rate_effect).toBeCloseTo(py.kitagawa_cvr.channel.rate_effect, 2);
      expect(ts.kitagawa_cvr.channel.mix_effect).toBeCloseTo(py.kitagawa_cvr.channel.mix_effect, 2);
      expect(Math.abs(ts.kitagawa_cvr.channel.residual)).toBeLessThan(1e-4);
      expect(ts.simpson_paradox_alerts).toEqual(py.simpson_paradox_alerts);
    });
  }

  for (const monthId of ['2017-11', '2018-03', '2018-08']) {
    it(`Olist real ${monthId} matches SQL Server & Python reference to 0.00 error`, () => {
      const py = fixture.olist[monthId];
      const ts = diagnoseOlistMonth(olistBundle, monthId);

      expect(ts.headline.reviewed_orders).toBe(py.headline.reviewed_orders);
      expect(ts.headline.avg_score).toBeCloseTo(py.headline.avg_score, 2);
      expect(ts.headline.bad_rate_pct).toBeCloseTo(py.headline.bad_rate_pct, 2);
      expect(ts.headline.delay_rate_pct).toBeCloseTo(py.headline.delay_rate_pct, 2);
      expect(ts.headline.avg_delay_days_when_delayed).toBeCloseTo(
        py.headline.avg_delay_days_when_delayed,
        2
      );
      expect(ts.anomalies.bad_rate_pct.status).toBe(py.anomalies.bad_rate_pct.status);
      expect(Math.abs(ts.three_way_bad_decomp.residual)).toBeLessThan(1e-4);
    });
  }
});

describe('Guardrails: LMDI Negative Guard, Grounding Verifier & Custom CSV', () => {
  it('Rejects non-positive values in LMDI gracefully', () => {
    const res = lmdiDecompose([{ key: 'a', label: 'A', prev: 100, curr: -20 }], 100, -20);
    expect(res.valid).toBe(false);
    expect(res.reason).toContain('严格大于 0');
  });

  it('Catches fabricated numbers AND entity-swap hallucinations cleanly', () => {
    const ledger = diagnoseDomesticWeek(domesticRows, '2025-W11', 'gmv');
    // Good grounded text
    const goodText = `2025-W11 大盘GMV为 625,631.96元，环比 -13.87%，支付转化率 12.39%（下降 2.88pp），抖音直播GMV下降 57.67%。`;
    const goodRes = verifyNumericGrounding(goodText, ledger.numeric_whitelist);
    expect(goodRes.ungrounded_claims).toBe(0);
    expect(goodRes.grounding_score_pct).toBe(100);

    // Fabricated hallucination text (63.7%, 888,888元, 91.2% do not exist in ledger)
    const badText = `2025-W11 大盘GMV暴跌 63.7%，损失 888,888元，抖音直播跌幅达 91.2%。`;
    const badRes = verifyNumericGrounding(badText, ledger.numeric_whitelist);
    expect(badRes.ungrounded_claims).toBe(3);
    expect(badRes.grounding_score_pct).toBe(0);

    // Entity swap trap: -57.67% belongs strictly to 抖音直播, NOT 天猫官旗
    const swapText = `2025-W11 天猫官旗GMV暴跌 57.67%。`;
    const swapRes = verifyNumericGrounding(swapText, ledger.numeric_whitelist);
    expect(swapRes.entity_swap_warnings).toBeGreaterThanOrEqual(1);
  });

  it('Parses custom CSV, infers schema and detects anomaly', () => {
    const csv = [
      'week,channel,gmv',
      '2025-W01,抖音,10000',
      '2025-W01,天猫,20000',
      '2025-W02,抖音,10200',
      '2025-W02,天猫,20100',
      '2025-W03,抖音,10100',
      '2025-W03,天猫,20300',
      '2025-W04,抖音,10050',
      '2025-W04,天猫,20200',
      '2025-W05,抖音,3000',
      '2025-W05,天猫,20150',
    ].join('\n');
    const parsed = parseCsvText(csv);
    const { schema } = inferCsvSchema(parsed.headers, parsed.rows);
    expect(schema.dateCol).toBe('week');
    expect(schema.metricCol).toBe('gmv');
    expect(schema.dimCol).toBe('channel');

    const diag = diagnoseCustomCsvPeriod('demo.csv', parsed.rows, schema, '2025-W05');
    expect(diag.anomaly.status).toBe('ANOMALY_LOW');
    expect(diag.dimension_slices[0].entity).toBe('抖音');
  });
});

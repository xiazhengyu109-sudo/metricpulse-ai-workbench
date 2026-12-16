import type {
  GroundingClaim,
  GroundingResult,
  WhitelistEntry,
  WhitelistValueKind,
} from './types';
import { roundTo } from './mathEngine';

const ENTITY_ALIASES: Record<string, string[]> = {
  曝光量: ['曝光'],
  '点击率 (CTR)': ['点击率', 'CTR'],
  加购率: ['加购率'],
  加购支付率: ['支付率', '加购支付率'],
  '客单价 (AOV)': ['客单价', 'AOV'],
  '成交额 (GMV)': ['GMV', '成交额'],
  '货品成本 (COGS)': ['COGS', '货品成本'],
  促销满减补贴: ['补贴', '满减'],
  渠道投放消耗: ['投放消耗', '投放'],
  退款损失: ['退款'],
  抖音直播: ['抖音'],
  天猫官旗: ['天猫'],
  小红书种草: ['小红书'],
  私域复购: ['私域'],
};

function inferValueKind(path: string): WhitelistValueKind {
  const low = path.toLowerCase();
  if (
    low.includes('pct') ||
    low.includes('rate') ||
    low.includes('cvr') ||
    low.includes('margin') ||
    low.includes('share') ||
    low.includes('effect') ||
    low.includes('delta_pp') ||
    low.includes('weight') ||
    low.includes('three_way')
  ) {
    return 'pct';
  }
  if (low.includes('roi') || low.includes('score') || low.includes('z_score')) {
    return 'ratio';
  }
  if (
    low.includes('orders') ||
    low.includes('clicks') ||
    low.includes('impressions') ||
    low.includes('count') ||
    low.includes('cnt') ||
    low.includes('days')
  ) {
    return 'count';
  }
  return 'amount';
}

export function extractWhitelistEntries(
  obj: unknown,
  entity: string | null = null,
  path = ''
): WhitelistEntry[] {
  const entries: WhitelistEntry[] = [];
  if (obj === null || obj === undefined) return entries;

  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => {
      entries.push(...extractWhitelistEntries(item, entity, `${path}[${idx}]`));
    });
    return entries;
  }

  if (typeof obj === 'object') {
    const rec = obj as Record<string, unknown>;
    const nextEntity =
      (typeof rec.entity === 'string' && rec.entity) ||
      (typeof rec.customer_state === 'string' && rec.customer_state) ||
      (typeof rec.primary_category_en === 'string' && rec.primary_category_en) ||
      (typeof rec.label === 'string' && rec.label) ||
      (typeof rec.ai_primary_tag_cn === 'string' && rec.ai_primary_tag_cn) ||
      entity;

    for (const [k, v] of Object.entries(rec)) {
      if (k === 'numeric_whitelist') continue;
      const nextPath = path ? `${path}.${k}` : k;
      entries.push(...extractWhitelistEntries(v, nextEntity, nextPath));
    }
    return entries;
  }

  if (typeof obj === 'number' && Number.isFinite(obj)) {
    const kind = inferValueKind(path);
    entries.push({ value: obj, entity, path, unit_hint: 'raw', value_kind: kind });
    if (Math.abs(obj) >= 1000 && kind === 'amount') {
      entries.push({
        value: roundTo(obj / 10000, 2),
        entity,
        path: `${path}_wan`,
        unit_hint: 'wan',
        value_kind: 'amount',
      });
    }
  }
  return entries;
}

const NUM_TOKEN_RE =
  /(?<![A-Za-z0-9_.])([+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[+-]?\d+(?:\.\d+)?)(?![0-9.])\s*(%|pp|个百分点|万元|万|元|BRL|倍|天|单)?/g;

function maskSameLength(text: string, regex: RegExp): string {
  return text.replace(regex, (m) => ' '.repeat(m.length));
}

function unitMatchesKind(unit: string, kind: WhitelistValueKind): boolean {
  if (unit === '%' || unit === 'pp' || unit === '个百分点') return kind === 'pct';
  if (unit === '元' || unit === '万' || unit === '万元' || unit === 'BRL') return kind === 'amount';
  if (unit === '倍') return kind === 'ratio';
  if (unit === '天' || unit === '单') return kind === 'count';
  return true; // bare numbers (e.g. Z-score, raw CSV numbers) can match any kind
}

/**
 * Upgraded Numeric Grounding Verifier:
 *  1. Preserves original string offsets (equal-length masking) so context snippets NEVER corrupt filenames/periods.
 *  2. Enforces unit-to-kind isolation (% / pp only match percentage/rate ledger entries -> prevents false collisions).
 *  3. Distinguishes exact VERIFIED vs APPROX_OK (loose business rounding) vs UNGROUNDED vs ENTITY_SWAP_WARN.
 */
export function verifyNumericGrounding(
  reportText: string,
  whitelist: WhitelistEntry[]
): GroundingResult {
  const knownEntities = Array.from(
    new Set(
      whitelist
        .map((e) => e.entity)
        .filter((e): e is string => typeof e === 'string' && e.length >= 2)
    )
  ).sort((a, b) => b.length - a.length);

  // Equal-length masking keeps character indices 100% aligned with `reportText`
  let maskedText = maskSameLength(reportText, /20\d{2}[-/][A-Za-z0-9]+/g);
  maskedText = maskSameLength(maskedText, /\bW\d{1,2}\b/g);
  maskedText = maskSameLength(
    maskedText,
    /1-2\s*星|4-5\s*星|Top\s*\d|P[0-3]|第\s*\d+\s*[步名条位周月]|[①②③④⑤]/g
  );

  const findClauseEntities = (prefixText: string): string[] => {
    const sentences = prefixText.split(/[。；！\n]/);
    const clause = sentences[sentences.length - 1] ?? '';
    const parts = clause.split(/[，、；]/);
    const subClause = parts[parts.length - 1] ?? '';

    for (const seg of [subClause, clause.slice(-24)]) {
      const hits: string[] = [];
      for (const ent of knownEntities) {
        if (seg.includes(ent)) {
          hits.push(ent);
        } else {
          const aliases = ENTITY_ALIASES[ent] ?? [];
          if (aliases.some((alias) => seg.includes(alias))) {
            hits.push(ent);
          }
        }
      }
      if (hits.length > 0) {
        return Array.from(new Set(hits));
      }
    }
    return [];
  };

  const claims: GroundingClaim[] = [];
  let verifiedCnt = 0;
  let approxCnt = 0;
  let entitySwapWarnings = 0;

  NUM_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = NUM_TOKEN_RE.exec(maskedText)) !== null) {
    const rawNumStr = match[1].replace(/,/g, '');
    const unit = match[2] ?? '';
    const val = Number(rawNumStr);
    if (!Number.isFinite(val)) continue;

    // Skip small bare indices, years, or qualitative threshold bounds like "<5%" / ">10%"
    if (!unit && ((val >= 0 && val <= 10 && Number.isInteger(val)) || (val >= 2015 && val <= 2030))) {
      continue;
    }
    const charBefore = reportText[match.index - 1] ?? '';
    if (charBefore === '<' || charBefore === '>' || charBefore === '＜' || charBefore === '＞') {
      continue;
    }

    const candidateVals = [val];
    if (unit === '万' || unit === '万元') {
      candidateVals.push(val * 10000);
    }

    const strictMatches: WhitelistEntry[] = [];
    const approxMatches: WhitelistEntry[] = [];

    for (const entry of whitelist) {
      if (!unitMatchesKind(unit, entry.value_kind)) continue;
      const ev = entry.value;
      const isPct = unit === '%' || unit === 'pp' || unit === '个百分点';
      const strictTol = isPct ? Math.max(0.16, Math.abs(ev) * 0.008) : Math.max(0.25, Math.abs(ev) * 0.012);
      const approxTol = isPct ? Math.max(0.85, Math.abs(ev) * 0.03) : Math.max(1.0, Math.abs(ev) * 0.035);

      const strictHit = candidateVals.some(
        (cv) => Math.abs(cv - ev) <= strictTol || Math.abs(Math.abs(cv) - Math.abs(ev)) <= strictTol
      );
      if (strictHit) {
        strictMatches.push(entry);
      } else {
        const approxHit = candidateVals.some(
          (cv) => Math.abs(cv - ev) <= approxTol || Math.abs(Math.abs(cv) - Math.abs(ev)) <= approxTol
        );
        if (approxHit) approxMatches.push(entry);
      }
    }

    const start = match.index;
    const end = start + match[0].length;
    // Snap context snippet cleanly to full sentence boundaries (never chops filenames/words mid-token)
    const sentStartIdx = (() => {
      const prefix = reportText.slice(0, start);
      const lastDelim = Math.max(prefix.lastIndexOf('。'), prefix.lastIndexOf('；'), prefix.lastIndexOf('\n'));
      const candidate = lastDelim >= 0 ? lastDelim + 1 : 0;
      return start - candidate <= 64 ? candidate : Math.max(0, start - 48);
    })();
    const sentEndIdx = (() => {
      const suffix = reportText.slice(end);
      const hits = [suffix.indexOf('。'), suffix.indexOf('；'), suffix.indexOf('\n')].filter((i) => i >= 0);
      const nextDelim = hits.length > 0 ? Math.min(...hits) : suffix.length;
      return nextDelim <= 36 ? end + nextDelim : Math.min(reportText.length, end + 28);
    })();
    const ctxWindow = reportText.slice(sentStartIdx, sentEndIdx).trim();
    const mentionedEntities = findClauseEntities(reportText.slice(Math.max(0, start - 40), start));

    let status: GroundingClaim['status'] = 'UNGROUNDED';
    let matchedPath: string | null = null;
    let note = '确定性账本（同量纲字段）中未找到容差内的基准数值';

    if (strictMatches.length > 0) {
      const matchedEntities = Array.from(
        new Set(strictMatches.map((x) => x.entity).filter((e): e is string => Boolean(e)))
      );
      const entityOverlap = mentionedEntities.some((me) => matchedEntities.includes(me));
      if (mentionedEntities.length > 0 && matchedEntities.length > 0 && !entityOverlap) {
        const globalMatch = strictMatches.find((x) => x.entity === null);
        if (!globalMatch) {
          status = 'ENTITY_SWAP_WARN';
          entitySwapWarnings += 1;
          matchedPath = strictMatches[0].path;
          note = `数值存在，但归属实体疑错配：本句提及 ${mentionedEntities.slice(0, 2).join('/')}，账本归属 ${matchedEntities.slice(0, 2).join('/')}`;
        } else {
          status = 'VERIFIED';
          verifiedCnt += 1;
          matchedPath = globalMatch.path;
          note = '全局基准指标核验通过';
        }
      } else {
        status = 'VERIFIED';
        verifiedCnt += 1;
        matchedPath = strictMatches[0].path;
        note = `命中确定性账本 (${matchedPath})`;
      }
    } else if (approxMatches.length > 0) {
      status = 'APPROX_OK';
      approxCnt += 1;
      matchedPath = approxMatches[0].path;
      note = `近似取整表达（基准值 ${approxMatches[0].value}，路径 ${matchedPath}）`;
    }

    claims.push({
      raw: `${match[1]}${unit}`,
      value: val,
      unit,
      status,
      matched_path: matchedPath,
      context: ctxWindow,
      note,
    });
  }

  const totalClaims = claims.length;
  const groundedTotal = verifiedCnt + approxCnt;
  const groundingScore = totalClaims > 0 ? roundTo((groundedTotal / totalClaims) * 100, 1) : 100.0;

  return {
    total_claims: totalClaims,
    verified_claims: verifiedCnt,
    approx_claims: approxCnt,
    ungrounded_claims: claims.filter((c) => c.status === 'UNGROUNDED').length,
    entity_swap_warnings: entitySwapWarnings,
    grounding_score_pct: groundingScore,
    claims,
  };
}

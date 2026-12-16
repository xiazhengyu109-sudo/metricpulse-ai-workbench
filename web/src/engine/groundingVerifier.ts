import type { GroundingClaim, GroundingResult, WhitelistEntry } from './types';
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

const NON_WAN_PATH_HINTS = [
  'pct',
  'rate',
  'cvr',
  'score',
  'z_score',
  'roi',
  'orders',
  'clicks',
  'impressions',
];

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
    entries.push({ value: obj, entity, path, unit_hint: 'raw' });
    if (Math.abs(obj) >= 1000 && !NON_WAN_PATH_HINTS.some((tok) => path.includes(tok))) {
      entries.push({
        value: roundTo(obj / 10000, 2),
        entity,
        path: `${path}_wan`,
        unit_hint: 'wan',
      });
    }
  }
  return entries;
}

const NUM_TOKEN_RE =
  /(?<![A-Za-z0-9_.])([+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?|[+-]?\d+(?:\.\d+)?)(?![0-9.])\s*(%|pp|个百分点|万元|万|元|BRL|倍|天|单)?/g;

/**
 * 1:1 TypeScript mirror of Python `engine_reference.verify_numeric_grounding`.
 * Checks numeric claims against deterministic whitelist + clause-scoped entity-swap detection.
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

  const cleanedText = reportText
    .replace(/20\d{2}[-/][A-Za-z0-9]+/g, ' ')
    .replace(/\bW\d{1,2}\b/g, ' ')
    .replace(/1-2\s*星|4-5\s*星|Top\s*\d|P[0-3]|第\s*\d+\s*[步名条位周月]|[①②③④⑤]/g, ' ');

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
  let entitySwapWarnings = 0;

  NUM_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = NUM_TOKEN_RE.exec(cleanedText)) !== null) {
    const rawNumStr = match[1].replace(/,/g, '');
    const unit = match[2] ?? '';
    const val = Number(rawNumStr);
    if (!Number.isFinite(val)) continue;

    if (!unit && ((val >= 0 && val <= 10 && Number.isInteger(val)) || (val >= 2015 && val <= 2030))) {
      continue;
    }

    const candidateVals = [val];
    if (unit === '万' || unit === '万元') {
      candidateVals.push(val * 10000);
    }

    const matches: WhitelistEntry[] = [];
    for (const entry of whitelist) {
      const ev = entry.value;
      const isPct = unit === '%' || unit === 'pp' || unit === '个百分点';
      const tol = isPct ? Math.max(0.16, Math.abs(ev) * 0.008) : Math.max(0.25, Math.abs(ev) * 0.012);
      const hit = candidateVals.some(
        (cv) => Math.abs(cv - ev) <= tol || Math.abs(Math.abs(cv) - Math.abs(ev)) <= tol
      );
      if (hit) matches.push(entry);
    }

    const start = match.index;
    const end = start + match[0].length;
    const ctxWindow = cleanedText.slice(Math.max(0, start - 22), Math.min(cleanedText.length, end + 16));
    const mentionedEntities = findClauseEntities(cleanedText.slice(Math.max(0, start - 40), start));

    let status: GroundingClaim['status'] = 'UNGROUNDED';
    let matchedPath: string | null = null;
    let note = '账本中未找到容差范围内的对应基准数值';

    if (matches.length > 0) {
      const matchedEntities = Array.from(
        new Set(matches.map((x) => x.entity).filter((e): e is string => Boolean(e)))
      );
      const entityOverlap = mentionedEntities.some((me) => matchedEntities.includes(me));
      if (mentionedEntities.length > 0 && matchedEntities.length > 0 && !entityOverlap) {
        const globalMatch = matches.find((x) => x.entity === null);
        if (!globalMatch) {
          status = 'ENTITY_SWAP_WARN';
          entitySwapWarnings += 1;
          matchedPath = matches[0].path;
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
        matchedPath = matches[0].path;
        note = `命中确定性账本 (${matchedPath})`;
      }
    }

    claims.push({
      raw: `${match[1]}${unit}`,
      value: val,
      unit,
      status,
      matched_path: matchedPath,
      context: ctxWindow.trim(),
      note,
    });
  }

  const totalClaims = claims.length;
  const groundingScore = totalClaims > 0 ? roundTo((verifiedCnt / totalClaims) * 100, 1) : 100.0;

  return {
    total_claims: totalClaims,
    verified_claims: verifiedCnt,
    ungrounded_claims: claims.filter((c) => c.status === 'UNGROUNDED').length,
    entity_swap_warnings: entitySwapWarnings,
    grounding_score_pct: groundingScore,
    claims,
  };
}

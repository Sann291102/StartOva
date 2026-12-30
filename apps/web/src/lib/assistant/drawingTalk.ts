import type { DrawingRecord } from '../charts/records';
import type { StudyId } from '../charts/studies/catalogue';

/**
 * Questions about what Tara drew: why it is there, why it went, and which of it still
 * counts. Pure: this file only reads the sentence. The answer comes from the records.
 */
export interface DrawingWish { op: 'why' | 'gone' | 'confirmed' | 'outdated'; about?: DrawingKind }

const KINDS = {
  bos: { words: /\bbos\b|\bbreaks?\s+of\s+structure\b/i, type: /^BOS$/, study: 'bos' },
  choch: { words: /\bchoch\b|\bchanges?\s+of\s+character\b/i, type: /^CHoCH$/, study: 'choch' },
  'higher-high': { words: /\bhigher\s+highs?\b|\bhh\b/i, type: /Higher high|\bHH\b/, study: 'swing-highs' },
  'higher-low': { words: /\bhigher\s+lows?\b|\bhl\b/i, type: /Higher low|\bHL\b/, study: 'swing-lows' },
  'lower-high': { words: /\blower\s+highs?\b|\blh\b/i, type: /Lower high|\bLH\b/, study: 'swing-highs' },
  'lower-low': { words: /\blower\s+lows?\b|\bll\b/i, type: /Lower low|\bLL\b/, study: 'swing-lows' },
  swing: { words: /\bswings?\b/i, type: /swing|^(Higher|Lower) /i, study: 'swing-points' },
  'trend-line': { words: /\btrend\s?lines?\b/i, type: /trend line/i, study: 'trend-line' },
  'order-block': { words: /\border\s?blocks?\b/i, type: /^Order block/, study: 'order-block' },
  demand: { words: /\bdemand\b/i, type: /^Demand/, study: 'demand' },
  supply: { words: /\bsupply\b/i, type: /^Supply/, study: 'supply' },
  gap: { words: /\b(?:fvgs?|(?:fair\s+value\s+)?gaps?|imbalances?)\b/i, type: /gap/i },
  sweep: { words: /\bsweeps?\b/i, type: /sweep/i, study: 'sweep' },
  liquidity: { words: /\bliquidity\b/i, type: /^Liquidity/, study: 'liquidity' },
  retest: { words: /\bretests?\b/i, type: /retest/i, study: 'break-retest' },
  breakout: { words: /\bbreak\s?(?:outs?|downs?)\b/i, type: /break(out|down)/i, study: 'breakouts' },
  range: { words: /\b(?:trading\s+range|range|consolidation)\b/i, type: /range/i, study: 'trading-range' },
  structure: { words: /\bstructures?\b/i, type: /structure|trend \(/i, study: 'structure' },
  support: { words: /\bsupports?\b/i, type: /^(Support|Breakdown)/ },
  resistance: { words: /\bresist[ae]nces?\b/i, type: /^(Resistance|Breakout)/ },
} satisfies Record<string, { words: RegExp; type: RegExp; study?: StudyId }>;
export type DrawingKind = keyof typeof KINDS;
export const isDrawingKind = (v: unknown): v is DrawingKind => typeof v === 'string' && Object.hasOwn(KINDS, v);

const kindIn = (text: string): DrawingKind | undefined => (Object.keys(KINDS) as DrawingKind[]).find((k) => KINDS[k].words.test(text));
export const isAbout = (r: Pick<DrawingRecord, 'type'>, kind?: DrawingKind): boolean => !kind || KINDS[kind].type.test(r.type);
/** The study that draws this kind, for a question about one that is not there yet. */
export const studyFor = (kind: DrawingKind): StudyId | undefined => { const k = KINDS[kind]; return 'study' in k ? k.study : undefined; };

const DRAWN = String.raw`(?:drawings?|markings?|marks?|lines?|boxes|box|labels?|annotations?|zones?|levels?)`;
const AWAY = String.raw`(?:clear|erase|delete|remove|hide|wipe|get\s+rid\s+of|clean\s+up)`;
const GONE = /\bwhy\b.*\b(?:gone|removed?|disappear(?:ed)?|vanish(?:ed)?|invalid(?:ated)?|cancel(?:l?ed)?|no\s+longer|not\s+(?:there|valid)|delet(?:ed?)|expired?|take(?:n)?\s+(?:it\s+|that\s+|them\s+)?(?:off|away))\b|\b(?:what|which)\b.*\b(?:drawings?|structures?|levels?|markings?|zones?)\b.*\b(?:invalid(?:ated)?|gone|removed|no\s+longer)\b/i;
const CONFIRMED = /\b(?:only|just)\b.*\bconfirmed\b|\bconfirmed\b.*\bonly\b|\b(?:hide|remove|clear)\b.*\b(?:unconfirmed|not\s+confirmed)\b/i;
const OUTDATED = new RegExp(String.raw`\b${AWAY}\b.*\b(?:outdated|out\s+of\s+date|old|expired|invalid(?:ated)?|stale|broken)\b.*\b(?:${DRAWN}|structures?|ones)\b`, 'i');
const WHY = new RegExp(String.raw`\bwhy\b.*\b(?:you|tara)\b.*\b(?:draw|drew|drawn|mark(?:ed)?|plot(?:ted)?|put|placed?|label(?:l?ed)?|call(?:ed)?)\b|\bwhy\b.*\b(?:is|are)\b.*\b(?:this|that|these|those|there)\b.*\b${DRAWN}\b|\bhow\s+did\s+you\s+(?:find|identify|detect|get)\b`, 'i');
const TELL = new RegExp(String.raw`\b(?:explain|describe|tell\s+me\s+(?:more\s+)?about)\b.*\b(?:your|these|those|this|that|the|all)\b.*\b(?:drawings?|markings?|annotations?|lines?)\b`, 'i');
/** "What does this BOS mean": it points at one, and does not ask for the word in general. */
const POINTS = /\b(?:explain|describe|what\s+(?:does|do|is|are)|tell\s+me\s+(?:more\s+)?about)\b.*\b(?:this|that|these|those|your)\b/i;

export function readDrawingWish(text: string): DrawingWish | null {
  const about = kindIn(text), on = about ? { about } : {};
  if (CONFIRMED.test(text)) return { op: 'confirmed' };
  if (OUTDATED.test(text)) return { op: 'outdated' };
  if (GONE.test(text)) return { op: 'gone', ...on };
  // A level is read again on the bars of now, and that answer is richer: `levelRequest.ts`.
  if (about === 'support' || about === 'resistance') return null;
  if (WHY.test(text) || TELL.test(text)) return { op: 'why', ...on };
  return about && about !== 'structure' && about !== 'range' && about !== 'gap' && POINTS.test(text) ? { op: 'why', about } : null;
}

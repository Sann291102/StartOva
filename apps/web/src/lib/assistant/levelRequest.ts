import type { LevelRequest, Side } from '../charts/levels';

/** What a sentence wants with support and resistance. No side means both. */
export interface LevelWish {
  op: 'draw' | 'remove' | 'explain' | 'again';
  side?: Side;
  scope?: LevelRequest['scope'];
  count?: number;
}

const SUPPORT = /\bsupports?\b/i;
const RESISTANCE = /\bresist[ae]nces?\b/i;
const BOTH = /\bs\s?[/&]\s?r\b|\bsnr\b/i;
/** Many things have levels. These words say it is these ones. */
const LEVELS = /\b(?:the|these|those|this|that|all|any|every|my|your|important|key|major|main|strong(?:est)?|price|structural|chart|horizontal|drawn)\s+(?:(?:important|key|major|main|strong|price|structural|chart|horizontal|drawn)\s+)*(?:levels|zones)\b|\b(?:this|that)\s+(?:level|zone)\b|^\s*(?:please\s+)?(?:draw|mark|plot|show|highlight|add|find|clear|remove|erase|hide|delete)\s+(?:me\s+)?(?:levels|zones)\b/i;
/** Levels of another kind, and the levels of a lesson. */
const OTHER = /\b(?:learning|lessons?|course|quiz|pivot|round|daily|circuit|extension|fib\w*|cpr|oi|open interest|value area|volume|supply|demand|liquidity|fvgs?|gaps?|risk|stop|vix)\b/i;
/** "Contact support", "does StartOva support crypto": the other meaning of the word. */
const HELP = /\b(?:contact|customer|help|e-?mail|phone|call|chat|tickets?|team|reach|brokers?|startova|app|page|cent(?:re|er)|agent|does|do\s+(?:you|we)|can\s+you\s+support|supports?\s+(?:for\s+)?(?:crypto|forex|options|futures|mcx|bse|nse|us|live|hindi|telugu))\b/i;

const REMOVE = /\b(?:clear|erase|delete|get\s+rid\s+of|take\s+(?:them\s+|it\s+)?(?:off|away)|remove|hide|wipe)\b/i;
export const AGAIN_RE = /\bre-?(?:calculate|compute|measure|draw|do|run|check)\b|\b(?:calculate|measure|draw|mark)\b.*\bagain\b|\b(?:refresh|update)\b/i;
const DRAW = /\b(?:draw|mark|plot|highlight|add|show|find|identify|detect|calculate|locate|display|give|put|see|list|get|where)\b/i;
const WHY = /\b(?:why|explain|describe|how\s+(?:did|do)\s+you|how\s+(?:strong|weak|good|reliable)|tell\s+me\s+(?:about|more)|what\s+(?:does|do)\b.*\bmean|what\s+(?:is|are)\s+(?:this|these|that|those))\b|\b(?:is|are)\b.*\b(?:strong|weak|reliable|important)\b|\bwill\b/i;
/** Points at a level that is there, and not at the word: "what is resistance" is a lesson. */
const POINTS = /\b(?:this|that|these|those|the|your|my|here|it|drawn|current|last)\b/i;

const NUMBERS: Record<string, number> = { one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
/** "But keep support", "except resistance": then the other one is meant. */
const KEEP = /\b(?:keep|leave|except|without|(?:and|but)\s+not)\s+(?:the\s+)?(support|resist[ae]nce)s?\b/i;
const COUNT = /(?<!\bnifty\s|\bnext\s)\b(one|single|two|three|four|five|six|\d{1,2})\s+(?:(?!min|minute|hour|day|week|month|bar|candle|and\b|or\b)[a-z]+\s+){0,2}(?:supports?|resist[ae]nces?|levels?|zones?)\b/i;

/** What is wanted with support and resistance, or null when the sentence is about something else. */
export function readLevelWish(text: string): LevelWish | null {
  const r = RESISTANCE.test(text), s = SUPPORT.test(text), both = BOTH.test(text) || (r && s);
  // Who says "draw" means the chart, also on "25800 call".
  const helpdesk = s && !r && !both && HELP.test(text) && !/\b(?:draw|mark|plot|highlight)\b/i.test(text);
  const named = r || both || (s && !helpdesk);
  const levels = !named && !OTHER.test(text) && LEVELS.test(text);
  const kept = KEEP.exec(text)?.[1]?.toLowerCase();
  const side: Side | undefined = kept ? (kept === 'support' ? 'resistance' : 'support') : both || !named ? undefined : r ? 'resistance' : 'support';
  const on = side ? { side } : {};

  if (AGAIN_RE.test(text) && !OTHER.test(text) && !helpdesk) {
    // "Refresh" and "update" alone can mean the page, the news, a profile.
    // "Recalculate" with nothing after it means what is on the chart; "recalculate my margin" does not.
    const bare = /\bre-?(?:calculate|compute|measure|draw)\b(?:\s+(?:it|them|that|this|again|now|everything))*\s*[.!]?\s*$/i.test(text);
    if (named || levels || bare) return { op: 'again', ...on };
  }
  if (!named && !levels) return null;
  if (REMOVE.test(text)) return { op: 'remove', ...on };
  if (WHY.test(text)) {
    if (POINTS.test(text) || /\bwill\b/i.test(text)) return { op: 'explain', ...on };
    return null;
  }
  // "What is the support here" looks for it; "what is support" and "define resistance" ask what the word means.
  if (/\b(?:what|define|definition|meaning|difference|teach|learn|how)\b/i.test(text) && !POINTS.test(text)) return null;
  // "Support" alone is too common a word: somebody has to ask for it to be shown.
  if (side === 'support' && !DRAW.test(text) && !/\bsupport\s+(?:levels?|zones?|areas?|lines?)\b/i.test(text) && !/\bwhat(?:’s|'s|\s+is|\s+are)\s+the\b/i.test(text)) return null;

  const said = COUNT.exec(text)?.[1]?.toLowerCase(), count = said ? (NUMBERS[said] ?? Number(said)) : 0;
  const scope = /\b(?:all|every|important|key|complete)\b/i.test(text) ? 'all' : /\b(?:major|main|strong(?:est)?|big|biggest|multiple|several|more)\b/i.test(text) || levels ? 'major' : undefined;
  return { op: 'draw', ...on, ...(scope ? { scope } : {}), ...(count > 0 ? { count } : {}) };
}

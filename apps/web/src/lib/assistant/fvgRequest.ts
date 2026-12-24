import { FVG_DEFAULT, FVG_MORE, FVG_MOST, type FvgRequest } from '../charts/fvg';

/**
 * How many fair value gaps a sentence asks for, and which ones.
 *
 * Only words that stand right beside the name count: "NIFTY 25300 CE", "on 15m" and
 * "29 dec" hold numbers too, and none of them is a number of gaps.
 */
const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const LATEST = new Set(['latest', 'last', 'newest', 'recent', 'past', 'previous']);
const ALL = new Set(['all', 'every', 'more']);
/** Words that may stand between the number and the name without changing either. */
const BESIDE = new Set([...Array.from(LATEST), ...Array.from(ALL), 'only', 'just', 'most', 'major', 'main', 'big', 'biggest', 'bigger', 'large', 'largest', 'important', 'clear', 'visible', 'open', 'unfilled', 'nearest', 'top', 'of', 'the', 'these', 'those', 'to', 'or', 'max', 'maximum', 'but', 'single']);
/** What may stand before a number of gaps. After any other word the number belongs to that word: "NIFTY 25300 FVG". */
const BEFORE = new Set(['draw', 'mark', 'show', 'find', 'plot', 'give', 'add', 'spot', 'put', 'see', 'get', 'highlight', 'display', 'want', 'need', 'make', 'me', 'us', 'you', 'please', 'and', 'then', 'now', 'with', 'about', 'around', 'exactly', 'a', 'an', 'other', 'another', 'next', 'up', 'least', 'than', 'have', 'be', 'can', 'into']);
/** What may follow a number behind the name. "FVG 15 min" and "FVG 29 dec" are no numbers of gaps. */
const AFTER = new Set(['on', 'in', 'here', 'please', 'for', 'at', 'and', 'now', 'then', 'from', 'one', 'ones']);

const isNumber = (w: string | undefined): boolean => !!w && (/^\d+$/.test(w) || UNITS.includes(w) || TENS.includes(w) || w === 'hundred' || w === 'thousand');

/** The largest number among these words: "3 to 4" is 4. Null when there is none. */
function numberIn(words: readonly string[]): number | null {
  let most: number | null = null, now: number | null = null, tens = false;
  const keep = () => { if (now !== null) most = Math.max(most ?? 0, now); now = null; tens = false; };
  for (const w of words) {
    if (/^\d+$/.test(w)) { keep(); now = Number(w); }
    else if (TENS.includes(w)) { keep(); now = (TENS.indexOf(w) + 2) * 10; tens = true; }
    else if (UNITS.includes(w)) {
      const n = UNITS.indexOf(w);
      if (tens && n > 0 && n < 10) { now = now! + n; tens = false; } else { keep(); now = n; }
    } else if (w === 'hundred' || w === 'thousand') { now = (now ?? 1) * (w === 'hundred' ? 100 : 1000); tens = false; }
    else keep();
  }
  keep();
  return most;
}

export function readFvgRequest(text: string): FvgRequest | { tooMany: number } {
  const lower = text.toLowerCase().replace(/fair\s+value\s+gap(s?)/g, 'fvg$1').replace(/imbalance(s?)/g, 'fvg$1');
  const words = lower.match(/[a-z0-9]+/g) ?? [];
  const at = words.findIndex((w) => w === 'fvg' || w === 'fvgs');
  const plain: FvgRequest = { count: FVG_DEFAULT, pick: 'major', exact: false };
  if (at < 0) return plain;

  let from = at;
  while (from > 0 && (BESIDE.has(words[from - 1]!) || isNumber(words[from - 1]))) from--;
  const before = words.slice(from, at);
  // A number that opens the group belongs to the word in front of it, unless that word asks for something.
  if (isNumber(before[0]) && from > 0 && !BEFORE.has(words[from - 1]!)) while (isNumber(before[0])) before.shift();

  let to = at + 1;
  while (to < words.length && (BESIDE.has(words[to]!) || isNumber(words[to]))) to++;
  const after = words.slice(at + 1, to);
  if (isNumber(after.at(-1)) && to < words.length && !AFTER.has(words[to]!)) while (isNumber(after.at(-1))) after.pop();

  const beside = [...before, ',', ...after];
  const one = words[at] === 'fvg' && (beside.includes('single') || /^an?$/.test(words[from - 1] ?? '') && BEFORE.has(words[from - 2] ?? 'draw'));
  const number = numberIn(beside) ?? (one ? 1 : null);
  if (number !== null && number > FVG_MOST) return { tooMany: number };

  const pick = beside.some((w) => LATEST.has(w)) ? 'latest' : 'major';
  if (number) return { count: number, pick, exact: true };
  if (beside.some((w) => ALL.has(w))) return { count: FVG_MORE, pick, exact: false };
  // "The latest FVG" is one; "the latest FVGs" are a few.
  if (pick === 'latest') return { count: words[at] === 'fvg' ? 1 : FVG_DEFAULT, pick, exact: true };
  return plain;
}

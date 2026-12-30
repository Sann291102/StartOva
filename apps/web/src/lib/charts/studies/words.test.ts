import { describe, expect, it } from 'vitest';
import { planUtterance } from '@/lib/assistant/planner';
import type { StudyId } from './catalogue';

const studyOf = (text: string) => planUtterance(text).steps.flatMap(({ action: a }) => (a.type === 'chartStudy' ? [a.study] : []))[0];

/** The requests of the plan "Tara draws on charts" that are answered by a finder, in its own words. */
const PLAN: Array<[string, StudyId]> = [
  ['Where is the nearest support?', 'nearest-support'], ['Draw the trend line', 'trend-line'], ['Join the lower highs', 'falling-line'], ['Is this a channel?', 'channel'], ['Mark the falling channel', 'channel'],
  ['Draw Fibonacci on the last move', 'fibonacci'], ['Show the extension levels', 'fib-extension'], ['Mark the last swing high and low', 'swing-range'], ['Show round numbers', 'round-numbers'],
  ['How big was that fall?', 'measure-fall'], ['Draw a regression channel', 'regression'], ['Draw a pitchfork', 'pitchfork'],
  ['Show the market structure', 'structure'], ['What is the structure here?', 'structure'], ['Where did structure break?', 'bos'], ['Did the trend change?', 'choch'], ['Mark every swing', 'swing-points'],
  ['Is it moving sideways?', 'trading-range'], ['Did it come back to test the level?', 'break-retest'], ['Why did it fall again?', 'failed-retest'], ['Was that a real breakout?', 'false-breakout'],
  ['How strong is this trend?', 'trend-strength'], ['Show the daily level on this chart', 'daily-level'],
  ['Has that gap been filled?', 'gap-filled'], ['Where is demand?', 'demand'], ['Where is supply?', 'supply'], ['Mark the order block', 'order-block'], ['Where is liquidity resting?', 'liquidity'],
  ['What was that spike down?', 'sweep'], ['Is price high or low in this range?', 'premium-discount'], ['Any gaps on the way down?', 'gaps-down'], ['Did a zone flip?', 'breaker'],
  ['Is this a double top?', 'double-top'], ['Is this a double bottom?', 'double-bottom'], ['It failed there three times?', 'triple-top'], ['Mark the triple bottom', 'triple-bottom'],
  ['Do you see a head and shoulders?', 'head-shoulders'], ['Is this the inverse one?', 'inverse-head-shoulders'], ['Is it a triangle?', 'triangle'], ['Mark this triangle', 'triangle'], ['Price is getting tight, show it', 'triangle'],
  ['Is this a wedge?', 'wedge'], ['Mark the falling wedge', 'wedge'], ['Is that a flag?', 'flag'], ['Mark the bear flag', 'flag'], ['What is this small triangle?', 'pennant'], ['Is this a cup and handle?', 'cup'],
  ['Box this sideways part', 'rectangle'], ['Is it a V or a round bottom?', 'turn-shape'],
  ['What is this candle?', 'this-candle'], ['Explain this candle', 'this-candle'], ['Is that engulfing?', 'engulfing'], ['Why is there no body?', 'doji'], ['What is this T shape?', 'dragonfly-doji'], ['And this upside-down T?', 'gravestone-doji'],
  ['Mark the morning star', 'morning-star'], ['Mark the evening star', 'evening-star'], ['Three strong greens?', 'white-soldiers'], ['Three strong reds?', 'black-crows'], ['Is this an inside bar?', 'inside-bar'],
  ['This bar is bigger than the last?', 'outside-bar'], ['What is this small one inside?', 'harami'], ['A candle without wicks?', 'marubozu'], ['Same low twice?', 'tweezer-lows'],
  ['Did the averages cross?', 'average-cross'], ['Is there a squeeze?', 'squeeze'], ['Which average fits this chart?', 'best-average'], ['When was RSI above 70?', 'rsi-high'], ['Is there divergence?', 'divergence'],
  ['Any divergence at the lows?', 'divergence-low'], ['Where did MACD cross?', 'macd-cross'], ['Why did it jump there?', 'volume-spike'], ['VWAP from that low', 'vwap-low'], ['Profile only the last fall', 'profile-fall'],
  ['Where is the value area?', 'value-area'], ['Was there volume on the break?', 'breakout-volume'], 
  ['Mark yesterday’s high and low', 'previous-day'], ['Draw CPR', 'cpr'], ['Mark the first 30 minutes', 'opening-range'], ['How big was the gap?', 'opening-gap'], ['It opened lower, show me', 'opening-gap'],
  ['Has the morning gap filled?', 'opening-gap-filled'], ['Split the day for me', 'day-parts'], ['Which day is expiry?', 'expiry'], ['Which strikes have the most OI?', 'open-interest'], ['Mark the RBI announcement', 'news'], ['Show the circuit limits', 'circuit'],
  ['Explain this chart to me', 'explain'], ['What happened here?', 'breakdown'], ['Get my chart ready for today', 'morning'], ['Apply the trend set', 'trend-set'], ['Apply the range set', 'range-set'],
  ['Compare these two rallies', 'compare-moves'], ['Has this shape happened before?', 'look-alike'], ['Show my paper trades from today', 'my-trades'], ['Where did I break my rule?', 'rule-break'],
  ['Teach me support with a real example', 'lesson'], ['Play it bar by bar', 'replay'], ['What changed since yesterday?', 'since-yesterday'],
  ['Mark the last swing low', 'swing-low'], ['Draw the double top', 'double-top'], ['Draw a trend line here', 'trend-line'], ['Is that support still good?', 'support-check'], ['Mark today’s high', 'day-high'],
];

/** The same things, as people name several of them or the thing itself. */
const ALSO: Array<[string, StudyId]> = [
  ['Show retests', 'break-retest'], ['Show me the retests', 'break-retest'], ['Show failed retests', 'failed-retest'],
  ['Show failed breakouts', 'false-breakout'], ['Mark the false breakouts', 'false-breakout'], ['Show failed breakdowns', 'false-breakout'], ['Show breakouts', 'breakouts'], ['Mark the breakdowns', 'breakouts'],
  ['Draw liquidity zones', 'liquidity'], ['Show me the liquidity zones', 'liquidity'], ['Mark the liquidity', 'liquidity'], ['Show liquidity sweeps', 'sweep'], ['Draw the liquidity sweep', 'sweep'],
  ['Draw the consolidation', 'trading-range'], ['Is this a consolidation?', 'trading-range'], ['Show consolidation zones', 'trading-range'], ['Is it consolidating?', 'trading-range'],
];

describe('the words of the plan', () => {
  it.each([...PLAN, ...ALSO])('%s', (text, study) => expect(studyOf(text)).toBe(study));
});

/** Sentences that share a word with a study and mean something else. */
describe('what is no request to draw', () => {
  it.each([
    'show NIFTY future', 'show the future contract of NIFTY', 'show fee structure', 'contact the support channel', 'show me the order entry', 'show the option chain for this expiry', 'flag this message', 'supply chain news', 'show momentum stocks',
    'show the highest volume stocks', 'compare the moves of TCS and INFY', 'what changed in the market since yesterday', 'open the browser extension', 'which stocks are in demand', 'show my stop loss orders',
    'What is a double top?', 'what is a hammer', 'explain fibonacci', 'What is a fair value gap', 'what does divergence mean',
    'open RELIANCE chart', 'open the option chain', 'what is NIFTY 50 trading at', 'RELIANCE day range', 'analyse NIFTY on 15m', 'analyse the current chart',
    'open news', 'show the news feed', 'were FIIs buying today', 'open Portfolio', 'show my trades', 'open Research', 'contact support', 'open NIFTY 24300 call of 21st July', 'switch to dark mode', 'what can you do', 'show the blotter',
    'what is a retest', 'what is consolidation', 'what is liquidity', 'show stocks in consolidation', 'show the news on bank consolidation', 'show the liquidity of TCS', 'show the most liquid stocks',
  ])('%s', (text) => {
    expect(studyOf(text)).toBeUndefined();
    // Nor may the refusals about the future and about places to trade fire on it.
    expect(planUtterance(text).reply).not.toMatch(/what has happened|places to buy or sell/);
  });
  it('the footprint is a view of Intelligence', () => expect(planUtterance('Open this bar’s footprint').steps[0]!.action).toEqual({ type: 'navigate', href: '/intelligence?view=footprint' }));
});

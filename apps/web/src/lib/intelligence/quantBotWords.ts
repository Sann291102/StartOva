import type { BotKind } from './quantBots';

/** What each bot is and how it decides, in the words of the screen. The rules themselves are in `packages/strategy-core/src/quant-bots.ts`. */
export const BOT_WORDS: Record<BotKind, { name: string; line: string; when: string; steps: string[] }> = {
  range: {
    name: 'Range', line: 'Bets that NIFTY ends inside the range the options expect', when: 'It decides at 15:05, two trading days before the options end.',
    steps: ['It adds the call and the put at the money. That is the straddle.', 'Straddle × 1.25 is the range the market itself expects.', 'It sells the first call and the first put outside that range, and buys the ones 200 points further.', 'So the largest loss is fixed: 200 minus what it collected. It holds until the options end.'],
  },
  spread: {
    name: 'Trend spread', line: 'Follows the 100-day trend, with a loss that is fixed', when: 'It decides at 15:05 on the first trading day after the options end.',
    steps: ['NIFTY above its 100-day average: it buys a call spread. Below: a put spread.', 'The two strikes stand 200 points apart.', 'It takes the first spread that costs 40% of that width or less, so it can earn one and a half times what it can lose.', 'The largest loss is the price paid. It holds until the options end.'],
  },
  straddle: {
    name: 'Cheap straddle', line: 'Buys a big move when the options ask little for it', when: 'It decides at 15:05 on the first trading day after the options end.',
    steps: ['It works the IV back out of the straddle’s price.', 'It compares that with how much NIFTY really moved in the last 20 days.', 'Only if the options ask less than that, it buys the call and the put.', 'The largest loss is the price paid, and every day of waiting costs. It holds until the options end.'],
  },
  trend: { name: 'Trend', line: 'Holds while NIFTY is above its 100-day average', when: 'It decides from 09:20, on the close of the day before.', steps: ['NIFTY closed above the average of its last 100 days: it buys the fund the next morning.', 'NIFTY closed below it: it sells.'] },
  dip: { name: 'Dip in an up-trend', line: 'Buys a sharp short fall, sells at the first recovery', when: 'It decides from 09:20, on the close of the day before.', steps: ['NIFTY must be above its 100-day average.', 'The RSI of two days under 10 is a sharp fall: it buys the fund the next morning.', 'NIFTY closes above its 5-day average: it sells.'] },
  steady: { name: 'Steady size', line: 'Always in the market, smaller when it gets wild', when: 'It decides from 09:20, on the close of the day before.', steps: ['It measures how much NIFTY swung in the last 20 days.', 'It holds 12% divided by that swing, at most everything.', 'It changes its size only when the share moves by more than a tenth.'] },
};

/** Measured on 1 January 2027 by these same rules, after costs. Settings and pass marks were fixed before the first result. */
const OPTIONS = '2022 to 2026, real option prices, one lot, after costs', INDEX = '2022 to 2026, real NIFTY prices, after costs';
export const BOT_TESTS: Record<BotKind, { span: string; verdict: string; facts: Array<[string, string]> }> = {
  range: { span: OPTIONS, verdict: 'It wins four times in five, and the fifth time takes it all back. In 60 wild weeks the far options had no stored price, so those weeks are not tested and the bot stays out of them.', facts: [['Trades', '179'], ['Won', '80%'], ['In all', '₹3,656'], ['Worst trade', '−₹11,725'], ['Good years', '4 of 5']] },
  spread: { span: OPTIONS, verdict: 'Following the trend lost, and the other side did not earn either. The trend did not say where the week ends.', facts: [['Trades', '238'], ['Won', '39%'], ['In all', '−₹36,798'], ['Worst trade', '−₹5,333'], ['Good years', '2 of 5']] },
  straddle: { span: OPTIONS, verdict: 'Buying only the cheap ones lost far less than buying every one (−₹3,96,096), but it still lost rupees.', facts: [['Trades', '69'], ['Won', '36%'], ['In all', '−₹20,029'], ['Worst trade', '−₹26,663'], ['Good years', '3 of 5']] },
  trend: { span: INDEX, verdict: 'Holding NIFTY all the time with the same average stake did better.', facts: [['Trades', '25'], ['The bot', '25.2%'], ['Just holding', '32.4%'], ['Deepest fall', '−14.3%']] },
  dip: { span: INDEX, verdict: 'Less than one point better than holding in five years, which is within luck.', facts: [['Trades', '33'], ['The bot', '6.5%'], ['Just holding', '5.8%'], ['Deepest fall', '−4.2%']] },
  steady: { span: INDEX, verdict: 'Holding NIFTY all the time with the same average stake did better.', facts: [['Changes', '44'], ['The bot', '34.9%'], ['Just holding', '44.8%'], ['Deepest fall', '−17.4%']] },
};

/** The eight sums, each with what 969 days of NIFTY and its weekly options say about it. */
export const SUM_FACTS: ReadonlyArray<{ key: string; what: string; sum: string; fact: string }> = [
  { key: 'day', what: 'Range for one day', sum: 'IV ÷ 16', fact: 'Yes, and it is a little too wide. NIFTY closed inside on 74% of days, where the sum says 68%.' },
  { key: 'expiry', what: 'Range to expiry', sum: 'one day × √days left', fact: 'Yes. NIFTY ended inside 71% to 74% of the time, with one to four days left.' },
  { key: 'own', what: 'The market’s own range', sum: 'straddle × 1.25', fact: 'Yes. The same range by another way.' },
  { key: 'iv', what: 'IV inside the price', sum: 'straddle ÷ (0.8 × NIFTY) × √(252 ÷ days)', fact: 'Close to the IV of the option chain with two to four days left. On the last day it reads about two points lower.' },
  { key: 'real', what: 'What NIFTY really moved', sum: 'last 20 days, for a year', fact: 'Options asked about a tenth more than NIFTY then moved. Costs eat that difference.' },
  { key: 'wait', what: 'Cost of waiting a day', sum: 'straddle ÷ (2 × days left)', fact: 'Yes, and a little more: with two days left, 27% of the price was gone a day later. The sum says 25%.' },
  { key: 'greeks', what: 'The call, if NIFTY rises 200 tomorrow', sum: 'delta + gamma + theta + vega', fact: 'Arithmetic, not tested on history. Right direction and falling IV can still lose.' },
  { key: 'loss', what: 'Largest loss of a spread', sum: 'price paid, or 200 − collected', fact: 'Always, before costs. That is why no bot sells an option without one bought behind it.' },
];

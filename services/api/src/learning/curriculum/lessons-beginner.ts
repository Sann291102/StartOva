import type { Lesson } from './types';

/**
 * Beginner track. Open to every signed-in learner. Each lesson explains how
 * a chart or a contract is READ; none says what to trade.
 */
export const BEGINNER_LESSONS: Lesson[] = [
  {
    id: 'candlestick-anatomy',
    track: 'beginner',
    topic: 'candlesticks',
    title: 'Reading a candlestick',
    summary: 'What the open, high, low and close of one candle tell you, and how body and wicks are measured.',
    minutes: 8,
    prerequisites: [],
    objectives: [
      { id: 'read-ohlc', text: 'Name the open, high, low and close of a candle and measure its body and wicks.', concept: 'candlestick-anatomy' },
      { id: 'candle-direction', text: 'Tell an up candle from a down candle from its open and close.', concept: 'candlestick-anatomy' },
      { id: 'range-vs-body', text: 'Distinguish a candle’s full range from its body.', concept: 'candlestick-anatomy' },
    ],
    sections: [
      {
        heading: 'Four prices in one shape',
        paragraphs: [
          'A candlestick summarises one period of trading, such as five minutes or one day, with four prices: where trading opened, the highest price, the lowest price and where it closed.',
          'The thick part is the body. It runs from the open to the close. The thin lines above and below are the wicks (also called shadows). The upper wick reaches the high; the lower wick reaches the low.',
        ],
        illustration: 'candle-anatomy',
      },
      {
        heading: 'Up and down candles',
        paragraphs: [
          'When the close is above the open, the period finished higher than it started: an up candle, usually drawn green or hollow. When the close is below the open it is a down candle, usually red or filled.',
          'The colour says only where the period ended relative to where it began. It does not say whether the next period will rise or fall.',
        ],
      },
      {
        heading: 'Measuring a candle',
        paragraphs: [
          'Body size is the distance between open and close. Upper wick is the high minus the higher of open and close. Lower wick is the lower of open and close minus the low. The range is the high minus the low, which always equals body plus both wicks.',
        ],
        points: ['Body = |close − open|', 'Upper wick = high − max(open, close)', 'Lower wick = min(open, close) − low', 'Range = high − low'],
      },
    ],
    keyTerms: [
      { term: 'OHLC', meaning: 'Open, high, low, close: the four prices of a period.' },
      { term: 'Body', meaning: 'The part between open and close.' },
      { term: 'Wick', meaning: 'The line from the body to the high or the low.' },
      { term: 'Range', meaning: 'High minus low.' },
    ],
    commonMistakes: [
      'Measuring the upper wick from the close on a down candle (it starts at the open, the top of that body).',
      'Treating the range and the body as the same thing.',
      'Reading a single green candle as a forecast.',
    ],
  },
  {
    id: 'candlestick-patterns',
    track: 'beginner',
    topic: 'candlesticks',
    title: 'Common candlestick shapes',
    summary: 'Doji, hammer, shooting star and engulfing candles: what each shape records, and why context decides what it means.',
    minutes: 10,
    prerequisites: ['candlestick-anatomy'],
    objectives: [
      { id: 'identify-doji', text: 'Recognise a doji from the size of its body relative to its range.', concept: 'candlestick-patterns' },
      { id: 'identify-wick-rejection', text: 'Recognise hammers and shooting stars from wick and body proportions.', concept: 'candlestick-patterns' },
      { id: 'identify-engulfing', text: 'Recognise an engulfing pair from two consecutive bodies.', concept: 'candlestick-patterns' },
      { id: 'pattern-context', text: 'Explain why the same shape means different things in different places on a chart.', concept: 'candlestick-patterns' },
    ],
    sections: [
      {
        heading: 'Shapes record a struggle',
        paragraphs: [
          'A candle’s shape shows how far price travelled inside the period and where it ended up. A long wick means price went somewhere and came back. A tiny body means the period ended near where it began.',
        ],
        illustration: 'candle-patterns',
      },
      {
        heading: 'Four shapes worth knowing',
        paragraphs: [
          'Doji: the body is very small compared with the range (a common working rule is a body under 10% of the range). Opening and closing prices were almost equal.',
          'Hammer: a small body near the top of the range with a lower wick at least twice the body. Price fell during the period and recovered most of the fall. Shooting star is the mirror: a long upper wick and a small body near the low.',
          'Engulfing: a second candle whose body completely covers the first candle’s body, in the opposite direction. A bullish engulfing is a down candle followed by a larger up candle; a bearish engulfing is the reverse.',
        ],
      },
      {
        heading: 'Context decides',
        paragraphs: [
          'A hammer after a long fall into a support zone records something different from the same hammer in the middle of a range. On its own, a shape is a description of one or two periods, not a signal. Lessons on support and resistance and on trend show how to read the place where a shape appears.',
        ],
      },
    ],
    keyTerms: [
      { term: 'Doji', meaning: 'A candle whose open and close are nearly equal.' },
      { term: 'Hammer', meaning: 'Small body near the high, long lower wick.' },
      { term: 'Shooting star', meaning: 'Small body near the low, long upper wick.' },
      { term: 'Engulfing', meaning: 'A body that fully covers the previous body, in the opposite direction.' },
    ],
    commonMistakes: [
      'Calling any small candle a doji without comparing the body with the range.',
      'Comparing wicks with the range instead of with the body when naming a hammer.',
      'Treating a shape as meaningful regardless of where it appears.',
    ],
  },
  {
    id: 'support-resistance',
    track: 'beginner',
    topic: 'support-resistance',
    title: 'Support and resistance zones',
    summary: 'How zones are identified from past reactions, how breakouts and false breakouts differ, and how a zone is evaluated.',
    minutes: 14,
    prerequisites: ['candlestick-anatomy'],
    objectives: [
      { id: 'identify-zones', text: 'Identify a support or resistance zone from repeated reactions at a price area.', concept: 'support-resistance' },
      { id: 'classify-reaction', text: 'Classify what price did at a zone: a reaction, a breakout or a false breakout.', concept: 'breakouts' },
      { id: 'evaluate-zone', text: 'Evaluate a zone by its touches, how recent they are and how strongly price reacted.', concept: 'support-resistance' },
      { id: 'role-reversal', text: 'Explain how a broken zone can act from the other side.', concept: 'support-resistance' },
    ],
    sections: [
      {
        heading: 'Zones, not lines',
        paragraphs: [
          'Support is a price area where falling prices have turned up before. Resistance is an area where rising prices have turned down. Because prices rarely turn at exactly the same number twice, these are drawn as zones: a band covering the turning points.',
          'A zone is identified by looking left: find two or more turning points (swing lows for support, swing highs for resistance) that sit close together, and draw the band from the lowest to the highest of them.',
        ],
        illustration: 'support-resistance',
      },
      {
        heading: 'What price can do at a zone',
        paragraphs: [
          'Reaction (rejection): price reaches the zone, may poke into it with a wick, and closes back on the side it came from.',
          'Breakout: a candle closes beyond the zone and the following candles stay beyond it.',
          'False breakout: a candle closes beyond the zone, but price returns inside within a few candles. The close beyond did not hold.',
          'The difference between a breakout and a false breakout is only known afterwards, which is why closes, not wicks, are used to describe them.',
        ],
      },
      {
        heading: 'Evaluating a zone',
        paragraphs: [
          'Not every zone deserves the same attention. Analysts usually weigh how many times price reacted there, how recent those reactions were, how strongly price moved away, and whether the zone is visible on a higher timeframe. More touches show the area mattered; very many touches can also mean the resting orders there are being used up.',
        ],
        points: ['Touches: two is the minimum to call it a zone', 'Recency: recent reactions describe current behaviour better', 'Reaction strength: how far price moved away', 'Timeframe: a daily zone outweighs a five-minute one'],
      },
      {
        heading: 'Role reversal',
        paragraphs: [
          'After a breakout, a former resistance zone often acts as support when price returns to it from above, and a former support acts as resistance from below. This is called role reversal, and the return is often called a retest.',
        ],
        illustration: 'role-reversal',
      },
    ],
    keyTerms: [
      { term: 'Support zone', meaning: 'An area where falling prices turned up before.' },
      { term: 'Resistance zone', meaning: 'An area where rising prices turned down before.' },
      { term: 'Breakout', meaning: 'A close beyond a zone that holds.' },
      { term: 'False breakout', meaning: 'A close beyond a zone followed by a return inside.' },
      { term: 'Retest', meaning: 'A return to a broken zone from the other side.' },
    ],
    commonMistakes: [
      'Calling a wick through a zone a breakout (a breakout is judged on closes).',
      'Drawing a zone from a single turning point.',
      'Treating a zone as an exact price instead of an area.',
    ],
  },
  {
    id: 'trend-basics',
    track: 'beginner',
    topic: 'trend',
    title: 'Trend: higher highs and higher lows',
    summary: 'How swing highs and lows define an uptrend, a downtrend or a range, and how a moving average describes direction.',
    minutes: 10,
    prerequisites: ['candlestick-anatomy'],
    objectives: [
      { id: 'classify-trend', text: 'Classify a sequence of swing highs and lows as an uptrend, a downtrend or a range.', concept: 'trend' },
      { id: 'moving-average-position', text: 'Describe price relative to a moving average and what the average’s slope shows.', concept: 'moving-average' },
      { id: 'trend-vs-range', text: 'Tell a trending market from a ranging one.', concept: 'trend' },
    ],
    sections: [
      {
        heading: 'Swings define a trend',
        paragraphs: [
          'Price moves in swings. A swing high is a peak with lower highs on both sides; a swing low is a trough with higher lows on both sides.',
          'An uptrend is a series of higher highs and higher lows. A downtrend is a series of lower highs and lower lows. When highs and lows stay roughly level, the market is ranging.',
        ],
        illustration: 'trend-swings',
      },
      {
        heading: 'Moving averages',
        paragraphs: [
          'A simple moving average is the mean of the last N closes. When price is above a rising average, the recent closes are higher than the older ones; when price is below a falling average, the opposite. The average lags price because it is built from past closes.',
        ],
      },
      {
        heading: 'Trend or range?',
        paragraphs: [
          'A range shows overlapping swings with no progress, and a moving average that flattens as price crosses it back and forth. A trend shows swings that progress in one direction and an average with a clear slope.',
        ],
      },
    ],
    keyTerms: [
      { term: 'Swing high / low', meaning: 'A peak or trough with lower highs (or higher lows) on both sides.' },
      { term: 'Uptrend', meaning: 'Higher highs and higher lows.' },
      { term: 'Downtrend', meaning: 'Lower highs and lower lows.' },
      { term: 'Moving average', meaning: 'The mean of the last N closes.' },
    ],
    commonMistakes: [
      'Calling a trend from a single higher high without a higher low.',
      'Expecting a moving average to turn before price does.',
    ],
  },
  {
    id: 'risk-basics',
    track: 'beginner',
    topic: 'risk-management',
    title: 'Risk per trade and position size',
    summary: 'How a fixed risk per trade, the distance to a stop and position size relate, and what an R multiple measures.',
    minutes: 12,
    prerequisites: [],
    objectives: [
      { id: 'position-size', text: 'Compute a position size from capital, risk per trade and stop distance.', concept: 'position-sizing' },
      { id: 'risk-reward', text: 'Express a planned outcome as a multiple of the amount at risk (R).', concept: 'risk-reward' },
      { id: 'max-loss', text: 'Compute the most a planned trade could lose.', concept: 'position-sizing' },
    ],
    sections: [
      {
        heading: 'Risk is decided first',
        paragraphs: [
          'Risk management starts with a question that has nothing to do with the chart: how much of the account is one idea allowed to lose? Many educators use 0.5% to 2% of capital per trade as a reference range.',
          'The stop distance is the gap between the reference price and the price at which the idea is considered wrong. Position size is then the amount at risk divided by that distance.',
        ],
        points: ['Amount at risk = capital × risk %', 'Position size (units) = amount at risk ÷ stop distance per unit'],
      },
      {
        heading: 'R multiples',
        paragraphs: [
          'R is the amount at risk on one trade. An outcome of +2R means the trade made twice what it risked; −1R means it lost the planned amount. Measuring in R makes results comparable across different prices and sizes.',
        ],
        illustration: 'risk-reward',
      },
      {
        heading: 'Why size follows the stop',
        paragraphs: [
          'A wider stop with the same amount at risk means a smaller position. Keeping the amount at risk fixed is what stops one wide stop from causing an outsized loss. On StartOva these ideas are practised with paper trades only.',
        ],
      },
    ],
    keyTerms: [
      { term: 'Risk per trade', meaning: 'The share of capital one idea may lose.' },
      { term: 'Stop distance', meaning: 'Reference price minus the price where the idea is wrong.' },
      { term: 'R', meaning: 'The amount at risk on one trade.' },
    ],
    commonMistakes: [
      'Dividing the amount at risk by the share price instead of by the stop distance.',
      'Forgetting to convert the risk percentage (1% is 0.01).',
      'Widening a stop without reducing size.',
    ],
  },
  {
    id: 'options-basics',
    track: 'beginner',
    topic: 'options',
    title: 'Options fundamentals',
    summary: 'Calls and puts, strike and premium, intrinsic and time value, moneyness, and what a buyer can lose.',
    minutes: 14,
    prerequisites: [],
    objectives: [
      { id: 'intrinsic-value', text: 'Compute the intrinsic value of a call or a put.', concept: 'option-value' },
      { id: 'moneyness', text: 'Classify an option as in, at or out of the money.', concept: 'moneyness' },
      { id: 'time-value', text: 'Split a premium into intrinsic value and time value.', concept: 'option-value' },
      { id: 'buyer-max-loss', text: 'State the most an option buyer can lose.', concept: 'option-payoff' },
    ],
    sections: [
      {
        heading: 'Rights, not obligations',
        paragraphs: [
          'A call option gives its buyer the right to buy the underlying at the strike price until expiry. A put gives the right to sell at the strike. The buyer pays a premium for that right; the seller receives it and takes on the obligation.',
        ],
      },
      {
        heading: 'Intrinsic value and moneyness',
        paragraphs: [
          'Intrinsic value is what the option would be worth if exercised now: for a call, spot minus strike when spot is above the strike, otherwise zero; for a put, strike minus spot when spot is below the strike, otherwise zero.',
          'An option with intrinsic value is in the money. When spot is close to the strike it is at the money. When it has no intrinsic value it is out of the money.',
        ],
        points: ['Call intrinsic = max(spot − strike, 0)', 'Put intrinsic = max(strike − spot, 0)'],
      },
      {
        heading: 'Time value',
        paragraphs: [
          'The premium is usually more than the intrinsic value. The rest is time value: what the market pays for the chance that the option gains value before expiry. Time value shrinks towards zero as expiry approaches.',
        ],
        points: ['Time value = premium − intrinsic value'],
      },
      {
        heading: 'What a buyer can lose',
        paragraphs: [
          'The most an option buyer can lose is the premium paid (times the lot size). The seller’s possible loss can be much larger, which is why selling options needs margin.',
        ],
      },
    ],
    keyTerms: [
      { term: 'Strike', meaning: 'The price at which the option can be exercised.' },
      { term: 'Premium', meaning: 'The price of the option.' },
      { term: 'Intrinsic value', meaning: 'Value if exercised now.' },
      { term: 'Time value', meaning: 'Premium minus intrinsic value.' },
    ],
    commonMistakes: [
      'Using strike minus spot for a call.',
      'Treating the whole premium as intrinsic value.',
      'Calling an option in the money because its premium is high.',
    ],
  },
];

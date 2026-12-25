import type { Lesson } from './types';

/** Intermediate track. Requires Learning Pro (or Intelligence/Sentinel access, as today). */
export const INTERMEDIATE_LESSONS: Lesson[] = [
  {
    id: 'indicators-core',
    track: 'intermediate',
    topic: 'indicators',
    title: 'Reading RSI, MACD and ATR',
    summary: 'What three common indicators measure, how they are calculated, and how their readings are described without turning them into signals.',
    minutes: 14,
    prerequisites: ['trend-basics'],
    objectives: [
      { id: 'read-rsi', text: 'Describe an RSI reading against the conventional 30 and 70 levels.', concept: 'rsi' },
      { id: 'read-macd', text: 'Read the MACD line, its signal line and the histogram between them.', concept: 'macd' },
      { id: 'use-atr', text: 'Use ATR to express a distance in units of typical movement.', concept: 'atr' },
    ],
    sections: [
      {
        heading: 'Indicators are formulas',
        paragraphs: [
          'Every indicator is a formula applied to past prices. It re-describes what already happened; it does not add information the candles did not contain. StartOva shows the formula next to every value for that reason.',
        ],
      },
      {
        heading: 'RSI',
        paragraphs: [
          'The Relative Strength Index compares the average gain with the average loss over 14 closes and scales the result from 0 to 100. Readings above 70 are conventionally called overbought and below 30 oversold. In a strong trend RSI can stay beyond those levels for a long time, so the words describe the recent balance of gains and losses, not a turning point.',
        ],
      },
      {
        heading: 'MACD',
        paragraphs: [
          'MACD is the 12-period exponential average of closes minus the 26-period one. The signal line is a 9-period average of MACD. The histogram is MACD minus signal: positive when MACD is above its signal line, negative when below.',
        ],
        points: ['MACD = EMA12 − EMA26', 'Signal = EMA9 of MACD', 'Histogram = MACD − signal'],
      },
      {
        heading: 'ATR',
        paragraphs: [
          'The Average True Range (ATR) averages the true range of the last 14 bars. True range is the largest of: high minus low, high minus the previous close, and the previous close minus the low. It measures how much price moves, not which way, and is often used to size distances (for example a stop 1.5 ATR away).',
        ],
        illustration: 'volatility',
      },
    ],
    keyTerms: [
      { term: 'RSI', meaning: 'Compares average gain with average loss over 14 closes, scaled from 0 to 100.' },
      { term: 'MACD histogram', meaning: 'MACD minus its signal line.' },
      { term: 'ATR', meaning: 'The average true range over 14 bars.' },
    ],
    commonMistakes: [
      'Reading RSI above 70 as a forecast of a fall.',
      'Confusing the MACD line with its histogram.',
      'Treating a high ATR as bullish or bearish (it has no direction).',
    ],
  },
  {
    id: 'market-structure',
    track: 'intermediate',
    topic: 'market-structure',
    title: 'Market structure: swings, breaks and changes of character',
    summary: 'Confirmed swing points, breaks of structure that continue a trend, and the first break against it.',
    minutes: 14,
    prerequisites: ['trend-basics', 'support-resistance'],
    objectives: [
      { id: 'confirm-swing', text: 'Confirm a swing point with bars on both sides.', concept: 'swing-point' },
      { id: 'identify-bos', text: 'Identify a break of structure from a close beyond the last swing.', concept: 'break-of-structure' },
      { id: 'identify-choch', text: 'Tell a change of character from a break of structure.', concept: 'change-of-character' },
    ],
    sections: [
      {
        heading: 'Confirmed swings',
        paragraphs: [
          'A swing high is only confirmed once later candles have printed lower highs after it. StartOva’s structure engine uses two candles on each side: a high is a swing high when it is higher than the two highs before and the two highs after it. Until those later candles exist, the newest high cannot be called a swing.',
        ],
      },
      {
        heading: 'Break of structure',
        paragraphs: [
          'In an uptrend, a close above the most recent confirmed swing high is a break of structure (BOS): the trend made a new high on a closing basis. In a downtrend, a close below the most recent swing low is the bearish equivalent.',
        ],
        illustration: 'structure-break',
      },
      {
        heading: 'Change of character',
        paragraphs: [
          'The first break against the prevailing trend, such as a close below the last higher low in an uptrend, is called a change of character (CHoCH). It records that the sequence of higher lows has ended; it does not by itself establish a downtrend.',
        ],
      },
    ],
    keyTerms: [
      { term: 'Swing point', meaning: 'A high or low with two lower highs (or higher lows) on each side.' },
      { term: 'BOS', meaning: 'A close beyond the last swing in the direction of the trend.' },
      { term: 'CHoCH', meaning: 'The first close beyond a swing against the trend.' },
    ],
    commonMistakes: [
      'Calling a wick beyond a swing a break of structure.',
      'Treating the newest high as a confirmed swing before later candles exist.',
      'Reading a change of character as a confirmed reversal.',
    ],
  },
  {
    id: 'liquidity',
    track: 'intermediate',
    topic: 'liquidity',
    title: 'Liquidity pools and sweeps',
    summary: 'Where resting orders gather, what buy-side and sell-side liquidity mean, and how a sweep differs from a break.',
    minutes: 12,
    prerequisites: ['market-structure'],
    objectives: [
      { id: 'locate-liquidity', text: 'Locate where resting orders are likely to gather on a chart.', concept: 'liquidity' },
      { id: 'sweep-vs-break', text: 'Tell a liquidity sweep from a break using the close.', concept: 'liquidity-sweep' },
      { id: 'name-liquidity', text: 'Name buy-side and sell-side liquidity correctly.', concept: 'liquidity' },
    ],
    sections: [
      {
        heading: 'Where orders rest',
        paragraphs: [
          'Many traders place protective stop orders just beyond obvious highs and lows. Above equal highs sit buy orders (stops on short positions and breakout entries): buy-side liquidity. Below equal lows sit sell orders: sell-side liquidity. These clusters are called liquidity pools.',
        ],
        illustration: 'liquidity-sweep',
      },
      {
        heading: 'Sweep or break?',
        paragraphs: [
          'A sweep trades beyond the pool, triggering the resting orders, and then closes back on the original side. A break closes beyond the pool and stays there. The wick is the same in both; the close tells them apart.',
        ],
      },
      {
        heading: 'Why it matters for reading charts',
        paragraphs: [
          'A sweep often appears where an obvious level was briefly exceeded. Describing it correctly, as liquidity taken and rejected, avoids calling every wick through a level a breakout.',
        ],
      },
    ],
    keyTerms: [
      { term: 'Buy-side liquidity', meaning: 'Resting buy orders above highs.' },
      { term: 'Sell-side liquidity', meaning: 'Resting sell orders below lows.' },
      { term: 'Sweep', meaning: 'Trades beyond a pool and closes back.' },
    ],
    commonMistakes: ['Swapping buy-side and sell-side.', 'Judging a sweep from the wick alone.'],
  },
  {
    id: 'options-greeks',
    track: 'intermediate',
    topic: 'options',
    title: 'Option Greeks: delta, theta and implied volatility',
    summary: 'How an option’s price responds to the underlying, to time passing and to changes in implied volatility.',
    minutes: 12,
    prerequisites: ['options-basics'],
    objectives: [
      { id: 'delta-estimate', text: 'Estimate an option’s price change from its delta.', concept: 'delta' },
      { id: 'theta-decay', text: 'Estimate time decay from theta.', concept: 'theta' },
      { id: 'iv-effect', text: 'Describe how a change in implied volatility affects premiums.', concept: 'implied-volatility' },
    ],
    sections: [
      {
        heading: 'Delta',
        paragraphs: [
          'Delta approximates how much the option price changes for a one-point move in the underlying. A call with delta 0.5 gains about 0.5 when the underlying rises 1 point. Put deltas are negative. Delta changes as price moves, so the estimate is only good for small moves.',
        ],
      },
      {
        heading: 'Theta',
        paragraphs: [
          'Theta is the approximate premium lost per day from time passing, all else equal. It is usually quoted as a negative number for option buyers and grows as expiry approaches, especially for at-the-money options.',
        ],
      },
      {
        heading: 'Implied volatility',
        paragraphs: [
          'Implied volatility (IV) is the volatility the option price implies. Higher IV means higher premiums for both calls and puts. After an expected event, IV often falls and premiums drop even if the underlying barely moves; this is called IV crush.',
        ],
      },
    ],
    keyTerms: [
      { term: 'Delta', meaning: 'Premium change per one-point move in the underlying.' },
      { term: 'Theta', meaning: 'Premium change per day from time passing.' },
      { term: 'IV', meaning: 'The volatility implied by option prices.' },
    ],
    commonMistakes: ['Giving puts a positive delta.', 'Expecting higher IV to raise calls but lower puts.'],
  },
];

/** Advanced track. Requires Learning Pro (or Intelligence/Sentinel access, as today). */
export const ADVANCED_LESSONS: Lesson[] = [
  {
    id: 'smc-framework',
    track: 'advanced',
    topic: 'smart-money-concepts',
    title: 'Smart Money Concepts: the sequence',
    summary: 'How liquidity, displacement, structure breaks, order blocks and fair value gaps are read together as one description of price.',
    minutes: 14,
    prerequisites: ['liquidity'],
    objectives: [
      { id: 'smc-order', text: 'Put the Smart Money Concepts sequence in its usual order.', concept: 'smart-money-concepts' },
      { id: 'identify-displacement', text: 'Identify displacement from candle size relative to ATR.', concept: 'displacement' },
      { id: 'smc-limits', text: 'State what the framework describes and what it does not claim.', concept: 'smart-money-concepts' },
    ],
    sections: [
      {
        heading: 'A vocabulary, not a promise',
        paragraphs: [
          'Smart Money Concepts (SMC) is a vocabulary for describing price in terms of where large orders are assumed to sit. It is a way of reading a chart, not proof of what institutions did, and StartOva never presents it as a forecast.',
        ],
      },
      {
        heading: 'The usual sequence',
        paragraphs: [
          'The framework typically describes: liquidity taken (a sweep of a high or low), then displacement (one or more large candles moving away fast), which breaks structure and often leaves a fair value gap, and then a return of price into the order block or gap.',
        ],
        illustration: 'smc-sequence',
      },
      {
        heading: 'Displacement',
        paragraphs: [
          'Displacement means candles that are large compared with recent movement. One way to make that measurable is the body size divided by ATR: StartOva’s structure engine requires the move away from a zone to be at least 1.5 ATR.',
        ],
      },
    ],
    keyTerms: [
      { term: 'Displacement', meaning: 'A fast move of unusually large candles.' },
      { term: 'Mitigation', meaning: 'Price returning to an order block or gap.' },
    ],
    commonMistakes: ['Treating the sequence as a guarantee.', 'Calling any large candle displacement without comparing it with ATR.'],
  },
  {
    id: 'order-blocks',
    track: 'advanced',
    topic: 'order-blocks',
    title: 'Order blocks',
    summary: 'How an order block is located, how its zone is drawn, and when it is considered tested or broken.',
    minutes: 12,
    prerequisites: ['smc-framework'],
    objectives: [
      { id: 'locate-order-block', text: 'Locate the order block candle before a displacement.', concept: 'order-block' },
      { id: 'order-block-bounds', text: 'Draw an order block’s zone from its candle.', concept: 'order-block' },
      { id: 'order-block-status', text: 'Classify an order block as fresh, tested or broken.', concept: 'order-block' },
    ],
    sections: [
      {
        heading: 'Locating it',
        paragraphs: [
          'A bullish order block is the last down candle before an upward displacement that breaks structure. A bearish order block is the last up candle before a downward displacement.',
        ],
        illustration: 'order-block',
      },
      {
        heading: 'Drawing the zone',
        paragraphs: [
          'The zone usually runs from that candle’s high to its low. Some analysts use the body only; StartOva’s structure engine uses the full range of the base candles.',
        ],
      },
      {
        heading: 'Fresh, tested, broken',
        paragraphs: [
          'A block is fresh until price returns into it, tested after one or more returns, and broken when a candle closes beyond its far edge (below the low of a bullish block, above the high of a bearish one).',
        ],
      },
    ],
    keyTerms: [
      { term: 'Bullish order block', meaning: 'Last down candle before an upward displacement.' },
      { term: 'Broken block', meaning: 'A close beyond the block’s far edge.' },
    ],
    commonMistakes: ['Picking the first down candle of the decline instead of the last one.', 'Calling a block broken on a wick.'],
  },
  {
    id: 'fair-value-gaps',
    track: 'advanced',
    topic: 'fair-value-gaps',
    title: 'Fair value gaps',
    summary: 'The three-candle imbalance: how it is identified, how its bounds are measured and when it counts as filled.',
    minutes: 10,
    prerequisites: ['smc-framework'],
    objectives: [
      { id: 'identify-fvg', text: 'Identify a fair value gap from three consecutive candles.', concept: 'fair-value-gap' },
      { id: 'fvg-bounds', text: 'Measure the bounds of a fair value gap.', concept: 'fair-value-gap' },
      { id: 'fvg-filled', text: 'Decide whether a later candle filled the gap.', concept: 'fair-value-gap' },
    ],
    sections: [
      {
        heading: 'Three candles',
        paragraphs: [
          'A bullish fair value gap exists when the high of candle 1 is below the low of candle 3. The middle candle moved so fast that the prices between them were never traded by candles 1 and 3. A bearish gap is the mirror: candle 1’s low above candle 3’s high.',
        ],
        illustration: 'fair-value-gap',
      },
      {
        heading: 'Bounds and fills',
        paragraphs: [
          'For a bullish gap the band runs from candle 1’s high (bottom) to candle 3’s low (top). The gap is filled when a later candle trades back down to candle 1’s high; partly filled when it only enters the band.',
        ],
      },
    ],
    keyTerms: [{ term: 'Fair value gap', meaning: 'Prices between candle 1 and candle 3 that candle 2 jumped across.' }],
    commonMistakes: ['Using candle 2’s range as the gap.', 'Comparing candle 1’s close with candle 3’s open.'],
  },
  {
    id: 'institutional-steps',
    track: 'advanced',
    topic: 'smart-money-concepts',
    title: 'Seven steps, in order: how the institutional traders read a chart',
    summary: 'The one rulebook StartOva’s institutional traders follow, step by step, with the measure behind each step and what ends a setup.',
    minutes: 15,
    prerequisites: ['order-blocks', 'fair-value-gaps'],
    objectives: [
      { id: 'steps-measure', text: 'Apply the measures of a sweep and of a strong move in ATR.', concept: 'displacement' },
      { id: 'steps-state', text: 'Say which step a setup has reached, or what ended it.', concept: 'smart-money-concepts' },
      { id: 'steps-limits', text: 'Separate what a price pattern shows from what institutional data shows.', concept: 'smart-money-concepts' },
    ],
    sections: [
      {
        heading: 'Why the order matters',
        paragraphs: [
          'Each step on its own is common. A sweep happens every day, and so does a gap. The rulebook counts a setup only when the steps follow one another: liquidity, sweep, strong move, break of structure, order block, and then the first return.',
          'The candle that breaks structure is step four. It is never the end of the sequence, because the return has not happened yet.',
        ],
        illustration: 'seven-steps',
      },
      {
        heading: 'The measure of each step',
        paragraphs: ['ATR is the average size of recent candles. Measuring in ATR lets one rule fit a stock at ₹400 and an index at 24,000.'],
        points: [
          '1. Liquidity: two or more lows within 0.25 ATR of each other, or the low of the day before.',
          '2. Sweep: a candle trades more than 0.25 ATR below them and closes back above.',
          '3. Strong move: price leaves by at least 1.5 ATR within six candles.',
          '4. Break of structure: a candle closes above the last confirmed swing high.',
          '5. Fair value gap: recorded when the move leaves one, and not required.',
          '6. Order block: the last down candle before the move, from its high to its low.',
          '7. Return: the first time price trades back into the block.',
        ],
      },
      {
        heading: 'What ends a setup',
        paragraphs: ['A setup ends when price trades past the end of the sweep, when a candle closes through the block, when price comes back before structure broke, or when the trading day is over. A swing is confirmed two candles after it forms, so nothing on the chart is moved afterwards.'],
      },
      {
        heading: 'Patterns are not proof',
        paragraphs: [
          'Order blocks and gaps are shapes in price. They do not show who traded. Figures such as FII and DII flows and open interest come from institutions, but they describe the whole market, often a day late.',
          'StartOva therefore shows the two apart, and tests the whole rulebook on past candles after costs before it is trusted.',
        ],
      },
    ],
    keyTerms: [
      { term: 'ATR', meaning: 'The usual size of a recent candle, with the gaps between candles counted.' },
      { term: 'Confirmed swing', meaning: 'A high or low with two smaller candles closed on each side.' },
    ],
    commonMistakes: ['Treating the breakout candle as the return.', 'Calling a close below the lows a sweep.', 'Reading an order block as evidence of who traded.'],
  },
  {
    id: 'risk-advanced',
    track: 'advanced',
    topic: 'risk-management',
    title: 'Expectancy, drawdown and losing streaks',
    summary: 'How win rate and average R combine into expectancy, why losses are harder to recover than they look, and how streaks happen.',
    minutes: 12,
    prerequisites: ['risk-basics'],
    objectives: [
      { id: 'expectancy', text: 'Compute expectancy in R from win rate and average win and loss.', concept: 'expectancy' },
      { id: 'drawdown-recovery', text: 'Compute the gain needed to recover from a drawdown.', concept: 'drawdown' },
      { id: 'losing-streaks', text: 'Explain why losing streaks are normal even with a positive expectancy.', concept: 'risk-of-ruin' },
    ],
    sections: [
      {
        heading: 'Expectancy',
        paragraphs: [
          'Expectancy is the average result per trade in R: win rate × average win minus loss rate × average loss. A 40% win rate with +2.5R average wins and −1R average losses has expectancy 0.4 × 2.5 − 0.6 × 1 = +0.4R.',
        ],
      },
      {
        heading: 'Drawdown is asymmetric',
        paragraphs: [
          'After a loss of L%, the account needs a gain of L ÷ (100 − L) × 100% to return to where it was. A 20% drawdown needs 25%; a 50% drawdown needs 100%.',
        ],
      },
      {
        heading: 'Streaks',
        paragraphs: [
          'Even with a positive expectancy, runs of losses occur by chance. With a 50% win rate, a run of five losses in a row has a probability of about 3% at any given point and becomes likely over hundreds of trades. Keeping risk per trade small is what lets an account survive those runs.',
        ],
      },
    ],
    keyTerms: [
      { term: 'Expectancy', meaning: 'The average result per trade, in R.' },
      { term: 'Drawdown', meaning: 'Fall from a peak in account value.' },
    ],
    commonMistakes: ['Thinking a 50% loss needs a 50% gain to recover.', 'Judging a method on win rate alone.'],
  },
];

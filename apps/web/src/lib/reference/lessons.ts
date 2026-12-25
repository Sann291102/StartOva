/**
 * The names of the lessons, for the search, which answers without asking the
 * server. A test holds this list equal to services/api/src/learning/curriculum.
 */
export const LESSON_NAMES: ReadonlyArray<{ id: string; title: string }> = [
  { id: 'candlestick-anatomy', title: 'Reading a candlestick' },
  { id: 'candlestick-patterns', title: 'Common candlestick shapes' },
  { id: 'support-resistance', title: 'Support and resistance zones' },
  { id: 'trend-basics', title: 'Trend: higher highs and higher lows' },
  { id: 'risk-basics', title: 'Risk per trade and position size' },
  { id: 'options-basics', title: 'Options fundamentals' },
  { id: 'indicators-core', title: 'Reading RSI, MACD and ATR' },
  { id: 'market-structure', title: 'Market structure: swings, breaks and changes of character' },
  { id: 'liquidity', title: 'Liquidity pools and sweeps' },
  { id: 'options-greeks', title: 'Option Greeks: delta, theta and implied volatility' },
  { id: 'smc-framework', title: 'Smart Money Concepts: the sequence' },
  { id: 'order-blocks', title: 'Order blocks' },
  { id: 'fair-value-gaps', title: 'Fair value gaps' },
  { id: 'institutional-steps', title: 'Seven steps, in order: how the institutional traders read a chart' },
  { id: 'risk-advanced', title: 'Expectancy, drawdown and losing streaks' },
];

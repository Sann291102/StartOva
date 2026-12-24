/**
 * What Tara can look for on a chart when somebody asks, and how they ask for it.
 *
 * Only names and words: the finders are in `run.ts`, so the command grammar stays small.
 * A study carries no price, no bar and no setting. The sentence chooses WHAT to look for;
 * the bars on the screen are the only source of WHERE it is.
 *
 * The same ids are allowed by the server (`services/startova-ai/src/assistant/plan-schema.ts`);
 * `catalogue.test.ts` compares the two lists.
 */
export const STUDY_IDS = ['gap-filled', 'gaps-down', 'swing-low', 'swing-high', 'day-high', 'day-low', 'support-check', 'resistance-check', 'average-cross', 'squeeze', 'rsi-high', 'macd-cross', 'trend-strength'] as const;
export type StudyId = (typeof STUDY_IDS)[number];

interface StudyWords {
  /** In the list of what is on the chart. */
  name: string;
  /** In a plan: "Mark the last swing low". */
  label: string;
  /** How people ask for it. The first study that matches is taken. */
  ask: RegExp;
}

export const STUDY_WORDS: Record<StudyId, StudyWords> = {
  // The gap of the morning is another question: that one is between two days.
  'gap-filled': { name: 'Newest gap', label: 'Check if the last gap was filled', ask: /^(?!.*\b(morning|opening|open|overnight)\b).*\b((has|did|is|was)\b.*\b(gap|fvg|imbalance)s?\b.*\b(fill(ed)?|closed)|(gap|fvg)\b.*\bfilled)\b/i },
  'gaps-down': { name: 'Gaps of falls', label: 'Mark the open gaps left by falls', ask: /\b(gaps?|imbalances?|fvgs?)\b.*\b(on|from|during)\b.*\b(way down|falls?|drop|decline)\b/i },
  'swing-low': { name: 'Last swing low', label: 'Mark the last swing low', ask: /\b(last|latest|recent|previous|nearest)\s+swing\s+low\b/i },
  'swing-high': { name: 'Last swing high', label: 'Mark the last swing high', ask: /\b(last|latest|recent|previous|nearest)\s+swing\s+high\b/i },
  'day-high': { name: 'High of the day', label: 'Mark the high of the day', ask: /\b(mark|draw|show|plot)\b.*\b(today[’']?s?|day[’']?s?|intraday)\s+high\b|\b(mark|draw|plot)\b.*\bhigh\s+of\s+(the\s+)?(day|today)\b/i },
  'day-low': { name: 'Low of the day', label: 'Mark the low of the day', ask: /\b(mark|draw|show|plot)\b.*\b(today[’']?s?|day[’']?s?|intraday)\s+low\b|\b(mark|draw|plot)\b.*\blow\s+of\s+(the\s+)?(day|today)\b/i },
  'support-check': { name: 'Support check', label: 'Check the support that is drawn', ask: /\b(is|has|did)\b.*\bsupport\b.*\b(still|good|hold(ing)?|held|valid|br(oke|oken|eak))\b/i },
  'resistance-check': { name: 'Resistance check', label: 'Check the resistance that is drawn', ask: /\b(is|has|did)\b.*\bresistance\b.*\b(still|good|hold(ing)?|held|valid|br(oke|oken|eak))\b/i },
  'average-cross': { name: 'Cross of averages', label: 'Find where two averages crossed', ask: /\b(averages?|emas?|smas?)\b.*\bcross(ed|es|ing)?\b|\bcross(ed|ing)?\b.*\b(averages?|emas?|smas?)\b/i },
  squeeze: { name: 'Narrowest bands', label: 'Find the narrowest part of the bands', ask: /\bsqueeze\b/i },
  'rsi-high': { name: 'RSI above 70', label: 'Mark where RSI was above 70', ask: /\brsi\b.*\b(above|over|past)\s*70\b/i },
  'macd-cross': { name: 'MACD crosses', label: 'Mark where MACD crossed its signal', ask: /\bmacd\b.*\bcross(ed|es|ing)?\b|\bcross(ed|es)?\b.*\bmacd\b/i },
  'trend-strength': { name: 'Slope of the trend', label: 'Measure the strength of the trend', ask: /\bhow strong\b.*\b(trend|move)\b|\bstrength of (the|this) trend\b/i },
};

/** Indicators a study reads. They stay on the chart, because the answer is about them. */
export interface StudyNeed { as: string; type: string; inputs?: Record<string, string | number>; label: string }
export const STUDY_NEEDS: Partial<Record<StudyId, readonly StudyNeed[]>> = {
  'average-cross': [{ as: 'fast', type: 'ema', inputs: { length: 9 }, label: 'EMA 9' }, { as: 'slow', type: 'ema', inputs: { length: 21 }, label: 'EMA 21' }],
  squeeze: [{ as: 'bands', type: 'bollinger-bands', label: 'Bollinger Bands' }],
  'rsi-high': [{ as: 'rsi', type: 'rsi', label: 'RSI' }],
  'macd-cross': [{ as: 'macd', type: 'macd', label: 'MACD' }],
  'trend-strength': [{ as: 'adx', type: 'average-directional-index', label: 'ADX' }],
};

export const isStudyId = (id: unknown): id is StudyId => (STUDY_IDS as readonly unknown[]).includes(id);

export function studyAskedFor(text: string): StudyId | null {
  return STUDY_IDS.find((id) => STUDY_WORDS[id].ask.test(text)) ?? null;
}

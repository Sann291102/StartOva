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
export const STUDY_IDS = ['gap-filled', 'gaps-down', 'swing-low', 'swing-high', 'day-high', 'day-low', 'support-check', 'resistance-check'] as const;
export type StudyId = (typeof STUDY_IDS)[number];

interface StudyWords {
  /** In a plan: "Mark the last swing low". */
  label: string;
  /** How people ask for it. The first study that matches is taken. */
  ask: RegExp;
}

export const STUDY_WORDS: Record<StudyId, StudyWords> = {
  // The gap of the morning is another question: that one is between two days.
  'gap-filled': { label: 'Check if the last gap was filled', ask: /^(?!.*\b(morning|opening|open|overnight)\b).*\b((has|did|is|was)\b.*\b(gap|fvg|imbalance)s?\b.*\b(fill(ed)?|closed)|(gap|fvg)\b.*\bfilled)\b/i },
  'gaps-down': { label: 'Mark the open gaps left by falls', ask: /\b(gaps?|imbalances?|fvgs?)\b.*\b(on|from|during)\b.*\b(way down|falls?|drop|decline)\b/i },
  'swing-low': { label: 'Mark the last swing low', ask: /\b(last|latest|recent|previous|nearest)\s+swing\s+low\b/i },
  'swing-high': { label: 'Mark the last swing high', ask: /\b(last|latest|recent|previous|nearest)\s+swing\s+high\b/i },
  'day-high': { label: 'Mark the high of the day', ask: /\b(mark|draw|show|plot)\b.*\b(today[’']?s?|day[’']?s?|intraday)\s+high\b|\b(mark|draw|plot)\b.*\bhigh\s+of\s+(the\s+)?(day|today)\b/i },
  'day-low': { label: 'Mark the low of the day', ask: /\b(mark|draw|show|plot)\b.*\b(today[’']?s?|day[’']?s?|intraday)\s+low\b|\b(mark|draw|plot)\b.*\blow\s+of\s+(the\s+)?(day|today)\b/i },
  'support-check': { label: 'Check the support that is drawn', ask: /\b(is|has|did)\b.*\bsupport\b.*\b(still|good|hold(ing)?|held|valid|br(oke|oken|eak))\b/i },
  'resistance-check': { label: 'Check the resistance that is drawn', ask: /\b(is|has|did)\b.*\bresistance\b.*\b(still|good|hold(ing)?|held|valid|br(oke|oken|eak))\b/i },
};

export const isStudyId = (id: unknown): id is StudyId => (STUDY_IDS as readonly unknown[]).includes(id);

export function studyAskedFor(text: string): StudyId | null {
  return STUDY_IDS.find((id) => STUDY_WORDS[id].ask.test(text)) ?? null;
}

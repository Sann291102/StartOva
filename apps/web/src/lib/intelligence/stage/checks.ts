/**
 * The ten checks of a record in plain words, in three questions (board
 * "Intelligence-Focus"). The keys and their order are those of `CHECK_KEYS` in
 * services/api/src/workstation/evidence-record.ts; a test holds the two together.
 */
export const CHECK_ORDER = ['board_rank', 'vwap_side', 'latest_bos', 'zone_unbroken', 'impulse_gap', 'recent_sweep', 'zone_fresh', 'sector_agrees', 'timeframes_agree', 'volume_participation'] as const;
export type CheckKey = (typeof CHECK_ORDER)[number];

export const CHECK_WORDS: Record<CheckKey, string> = {
  board_rank: 'It is among the strongest on its side',
  vwap_side: 'It is on the right side of its average traded price today',
  latest_bos: 'Its last break of structure went this way',
  timeframes_agree: 'The 15-minute and 1-hour charts point the same way',
  sector_agrees: 'Most of its sector points the same way',
  volume_participation: 'At least as much is traded as usual by this time',
  zone_unbroken: 'The setup has not been broken',
  zone_fresh: 'The setup is still fresh',
  impulse_gap: 'The move left a gap',
  recent_sweep: 'It swept an earlier swing in the last hour',
};

export const QUESTIONS: ReadonlyArray<{ title: string; keys: readonly CheckKey[] }> = [
  { title: 'Is the stock itself moving this way?', keys: ['board_rank', 'vwap_side', 'latest_bos', 'timeframes_agree'] },
  { title: 'Is anything else moving with it?', keys: ['sector_agrees', 'volume_participation'] },
  { title: 'Is the setup still in one piece?', keys: ['zone_unbroken', 'zone_fresh', 'impulse_gap', 'recent_sweep'] },
];

export type Mark = 'pass' | 'fail' | 'not_assessed';

/** The marks of a card, question by question. Null when the server sent none. */
export function marksOf(marks: string | null | undefined): Mark[][] | null {
  if (!marks || marks.length !== CHECK_ORDER.length) return null;
  const of = (key: CheckKey): Mark => ({ '1': 'pass', '0': 'fail' } as const)[marks[CHECK_ORDER.indexOf(key)] as '0' | '1'] ?? 'not_assessed';
  return QUESTIONS.map((q) => q.keys.map(of));
}

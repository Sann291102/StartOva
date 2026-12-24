/** Words and choices the Intelligence page and the older parts share. */
type BoardSide = 'bull' | 'bear';

/** Plain words for a run's trigger. Unknown triggers are shown as they are. */
export function triggerLabel(trigger: string): string {
  switch (trigger) {
    case 'structure-scan':
      return 'Pass on closed candles';
    case 'observe':
      return 'Observation pass';
    case 'watch':
      return 'Market-watch sweep';
    case 'reason':
      return 'Layer A reasoning run';
    case 'market-close':
      return 'Market-close review';
    case 'backtest':
      return 'Backtest replay';
    case 'chat':
      return 'Assistant request';
    default:
      return trigger;
  }
}

type SideLike = { status: 'record' | 'live'; open: boolean } | { status: 'none' };

/**
 * Which side the panel opens on: the caller's choice when given, else the
 * side with an open record, else a side with anything to show, else bullish.
 */
export function preferredSide(sides: { bull: SideLike; bear: SideLike }, wanted: BoardSide | null): BoardSide {
  if (wanted) return wanted;
  const open = (s: SideLike) => s.status !== 'none' && s.open;
  if (open(sides.bull)) return 'bull';
  if (open(sides.bear)) return 'bear';
  if (sides.bull.status !== 'none') return 'bull';
  if (sides.bear.status !== 'none') return 'bear';
  return 'bull';
}

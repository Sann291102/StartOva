/**
 * What the model may ask the chart to draw. It names a kind and nothing else: there is no
 * field for a price or a bar, so a level it made up has no way onto the chart. The page
 * checks the action again before it runs (`validateAction` in apps/web).
 */
const STUDIES = ['structure', 'structure-change', 'swing-points', 'bos', 'choch', 'trend-line', 'order-block', 'demand', 'supply', 'liquidity', 'sweep', 'breakouts', 'false-breakout', 'break-retest', 'trading-range', 'fibonacci', 'opening-range', 'previous-day', 'since-yesterday', 'explain'] as const;
export const DRAWABLE = ['support-resistance', 'support', 'resistance', 'fvg', ...STUDIES] as const;

export function drawAction(op: 'create' | 'remove', what: unknown): Record<string, unknown> | null {
  if (!(DRAWABLE as readonly unknown[]).includes(what)) return null;
  const off = op === 'remove';
  if (what === 'fvg') return off ? { type: 'chartClearDrawings', tag: 'fvg' } : { type: 'chartDetect', detector: 'fvg' };
  if (what === 'support-resistance' || what === 'support' || what === 'resistance') return { type: 'chartIndicator', indicator: 'support-resistance', op: off ? 'remove' : 'draw', ...(what === 'support-resistance' ? {} : { side: what }) };
  return { type: 'chartStudy', study: what, ...(off ? { op: 'remove' } : {}) };
}

/**
 * How far one agent opportunity actually got.
 *
 * A Trader CEO verdict of TRADE is permission to try the execution gates. It
 * is not an order, a fill or a position, and "TRADE (active)" on a screen was
 * read as all three. Every surface that shows a verdict or an opportunity takes
 * its stage from here, so none can call a plan a trade.
 *
 * Pure: the stage is read from rows already written (the gate outcome, the
 * trade claim, the order), never inferred from a verdict.
 */
export type TradeStage =
  /** The setup was seen and turned down before any plan was made. */
  | 'NOT_ACCEPTED'
  /** A complete plan exists; no gate has answered yet. */
  | 'PLANNED'
  /** The gates (or the Trader CEO) said no. No order was placed. */
  | 'REFUSED'
  /** Every gate passed and the plan is claimed; no order is recorded yet. */
  | 'APPROVED'
  /** An order exists and has not filled. */
  | 'SUBMITTED'
  | 'OPEN'
  | 'CLOSED'
  /** An execution was attempted and did not succeed. */
  | 'FAILED';

/** The five words the console shows for a trade or an agent. */
export type AgentStatusWord = 'Active' | 'Monitoring' | 'Executing' | 'Completed' | 'Failed';

export const STAGE_LABEL: Record<TradeStage, string> = {
  NOT_ACCEPTED: 'Not accepted',
  PLANNED: 'Plan only',
  REFUSED: 'Refused, no order',
  APPROVED: 'Approved, no order yet',
  SUBMITTED: 'Order placed, not filled',
  OPEN: 'Position open',
  CLOSED: 'Position closed',
  FAILED: 'Execution failed',
};

/** Refusal codes that mean an attempt broke, as opposed to a gate saying no. */
const FAILURE_REFUSALS = new Set(['order-failed', 'execution-error']);

export interface BrainStageInput {
  accepted: boolean;
  executionRefusal: string | null;
  trade: { positionStatus: string; entryOrderId: string | null } | null;
}

/** Path B: an `AutonomousCandidate` and the `AutonomousTrade` it may have produced. */
export function brainStage(i: BrainStageInput): TradeStage {
  if (i.trade) {
    switch (i.trade.positionStatus) {
      case 'OPEN':
        return 'OPEN';
      case 'CLOSED':
        return 'CLOSED';
      case 'FAILED':
        return 'FAILED';
      default:
        return i.trade.entryOrderId ? 'SUBMITTED' : 'APPROVED';
    }
  }
  if (!i.accepted) return 'NOT_ACCEPTED';
  if (i.executionRefusal) return FAILURE_REFUSALS.has(i.executionRefusal) ? 'FAILED' : 'REFUSED';
  return 'PLANNED';
}

/** Path A and the zone agent: an `ExecutionIntent`. */
export function intentStage(i: { status: string; positionState: string | null }): TradeStage {
  switch (i.status) {
    case 'REJECTED':
      return 'REFUSED';
    case 'FAILED':
      return 'FAILED';
    case 'SUBMITTED':
      return 'SUBMITTED';
    case 'FILLED':
      return i.positionState === 'CLOSED' ? 'CLOSED' : 'OPEN';
    case 'CLOSED':
      return 'CLOSED';
    default:
      return 'PLANNED';
  }
}

/** Status of one trade. Null when nothing was executed, so it has none. */
export function tradeStatusWord(stage: TradeStage): AgentStatusWord | null {
  switch (stage) {
    case 'APPROVED':
    case 'SUBMITTED':
      return 'Executing';
    case 'OPEN':
      return 'Monitoring';
    case 'CLOSED':
      return 'Completed';
    case 'FAILED':
      return 'Failed';
    default:
      return null;
  }
}

/**
 * What the CEO reports after deciding. Says what the verdict does in this mode,
 * because the bare "TRADE (active)" read as "a trade is active".
 */
export function ceoReportLine(symbol: string, verdicts: string[], mode: string): string {
  const tally = verdicts.join(', ');
  if (mode !== 'active') return `${symbol}: verdict ${tally}, recorded only (${mode} mode)`;
  return verdicts.includes('TRADE')
    ? `${symbol}: verdict ${tally}, passed on to the execution gates (not an order)`
    : `${symbol}: verdict ${tally}, entry withheld`;
}

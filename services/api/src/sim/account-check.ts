/** What a paper account says about itself, and what its rows say. */
export interface AccountFacts {
  startingBalance: number;
  cashBalance: number;
  marginUsed: number;
  realizedPnl: number;
  /** Charges and number of trades since the last balance reset. */
  charges: number;
  trades: number;
  /** Margin of every position, and margin blocked by every resting order. */
  positionMargin: number;
  restingMargin: number;
  /** Settled shares at their average cost, and how many there are. */
  settledCost: number;
  settledUnits: number;
}

export interface AccountVerdict {
  ok: boolean;
  /** Cash held beyond (or short of) what the account's history explains. */
  cashDrift: number;
  /** Margin in use beyond what its positions and resting orders explain. */
  marginDrift: number;
  negativeCash: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100 + 0;

/**
 * Does a paper account still add up? The rule is the one the schema states on
 * `PaperWallet.cashBalance`, plus settled shares, which were paid for in cash:
 *
 *   margin = positions + resting orders
 *   cash   = start + realised P&L − margin − charges − settled shares at cost
 *
 * Every amount is stored to the paisa, so each trade and each settled share may
 * lose a fraction of one. That much is allowed and no more.
 */
export function checkAccount(a: AccountFacts): AccountVerdict {
  const marginDrift = round2(a.marginUsed - a.positionMargin - a.restingMargin);
  const cashDrift = round2(a.cashBalance - (a.startingBalance + a.realizedPnl - a.marginUsed - a.charges - a.settledCost));
  const allowed = 0.05 + a.trades * 0.02 + a.settledUnits * 0.005;
  const negativeCash = a.cashBalance < 0;
  return { ok: Math.abs(cashDrift) <= allowed && Math.abs(marginDrift) <= allowed && !negativeCash, cashDrift, marginDrift, negativeCash };
}

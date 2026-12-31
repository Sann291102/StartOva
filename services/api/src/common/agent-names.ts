/**
 * The name a person reads for an agent id.
 *
 * The id (`Order.placedByAgent`, `ExecutionProfile.agent`) stays the identity:
 * it is what is stored and compared. These are display names only, and an id
 * with no entry is shown as itself rather than under a guessed name.
 */
const AGENT_NAMES: Record<string, string> = {
  'autonomous-brain': 'Intelligence Trading Agent',
  'autonomous-setup-scanner': 'Pattern Recognition Agent',
  'autonomous-position-manager': 'Position Manager',
  'trader-ceo': 'Trader CEO',
  'zone-structure': 'Zone Trading Agent',
  'institutional-stocks': 'Institutional Stock Trader',
  'institutional-options': 'Institutional Options Trader',
  'sentinel-alpha': 'Sentinel Alpha Agent',
  'sentinel-beta': 'Sentinel Beta Agent',
  'sentinel-gamma': 'Sentinel Gamma Agent',
};

export function agentName(id: string): string;
export function agentName(id: string | null | undefined): string | null;
export function agentName(id: string | null | undefined): string | null {
  if (!id) return null;
  return AGENT_NAMES[id] ?? id;
}

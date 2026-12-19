import { Badge } from '@startova/ui';
import { AGENT_EXIT_REASON_LABELS, type OrderAttribution } from '@/lib/oms';

/**
 * Marks an order or trade as the agent's or the trader's own.
 *
 * AGENT rows get a badge plus a second line saying which half of the agent's
 * trade this is — "Entry", or "Exit · Square-off" — so a position the agent
 * opened and then closed reads as an agent trade end to end. MANUAL rows are
 * deliberately quiet: the common case should not carry a badge of its own.
 */
export function OrderSourceBadge({ order, compact = false }: { order: OrderAttribution; compact?: boolean }) {
  if (order.source !== 'AGENT') {
    return compact ? null : <span className="text-[11px] text-faint">Manual</span>;
  }
  const agentLabel = order.agent ?? order.placedByAgent ?? 'Agent';
  const reason = order.exitReason ? (AGENT_EXIT_REASON_LABELS[order.exitReason] ?? order.exitReason) : null;
  const role = order.role === 'EXIT' ? (reason ? `Exit · ${reason}` : 'Exit') : order.role === 'ENTRY' ? 'Entry' : null;
  const corr = order.correlationId ?? order.decisionId ?? null;
  const title = [agentLabel, order.strategyName, role, corr ? `Correlation: ${corr}` : null].filter(Boolean).join(' — ');
  return (
    <span className="inline-flex flex-col items-start gap-0.5" title={title}>
      <Badge tone="brand" className="px-1.5 py-0 text-[9px]">
        {agentLabel}
      </Badge>
      {(role || (!compact && corr)) && (
        <span className="text-[10px] leading-tight text-muted">
          {[role, !compact && order.strategyName ? order.strategyName : null].filter(Boolean).join(' · ')}
          {!compact && corr ? ` · #${corr.slice(0, 8)}` : ''}
        </span>
      )}
    </span>
  );
}

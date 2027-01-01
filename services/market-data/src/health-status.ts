/**
 * How /health names the ingestor's state.
 *
 * Degraded rather than unhealthy when the feed is down: the service is still
 * up and the API still serves the last persisted prices. Disabled is its own
 * word so an operator can tell a maintenance window from a broken socket.
 */
export function marketDataHealthStatus(
  enabled: boolean,
  feedStatus: string,
): 'disabled' | 'ok' | 'degraded' {
  if (!enabled) return 'disabled';
  return feedStatus === 'connected' ? 'ok' : 'degraded';
}

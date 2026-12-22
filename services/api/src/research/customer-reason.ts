/** An environment-variable name, such as TWELVEDATA_API_KEY. */
const CONFIG_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/;
/** An instruction only the operator can follow. */
const OPERATOR_STEP = /\b(?:needs? restarting|restart the|current build)\b/i;

/**
 * The reason a customer reads when a research section has no data.
 *
 * Reasons are written by the data providers, and most are plain facts about the
 * company, so they pass through unchanged. The ones that name a setting or tell
 * someone to restart a service are for the operator: they stay in the log.
 */
export function customerReason(detail: string): string {
  if (CONFIG_NAME.test(detail)) return 'this data source is not set up on StartOva yet';
  if (OPERATOR_STEP.test(detail)) return 'this data source is not answering right now';
  return detail;
}

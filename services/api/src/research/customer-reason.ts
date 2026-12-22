/** A setting's name, such as TWELVEDATA_API_KEY. Limited to setting endings, so a symbol with an underscore is not one. */
const CONFIG_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:KEY|TOKEN|SECRET|URL|ID|PROVIDER|HOST)\b/;
/** A fault in StartOva's own data services, which only the operator can act on. */
const INTERNAL_FAULT = /\bbridge\b|\bfeed (?:is faulting|answered with)\b/i;

/**
 * The reason a customer reads when a research section has no data.
 *
 * Reasons are written by the data providers, and most are plain facts about the
 * company, so they pass through unchanged. The ones that name a setting or a
 * fault inside StartOva are for the operator: they stay in the log.
 */
export function customerReason(detail: string): string {
  if (CONFIG_NAME.test(detail)) return 'this data source is not set up on StartOva yet';
  if (INTERNAL_FAULT.test(detail)) return 'this data source is not answering right now';
  return detail;
}

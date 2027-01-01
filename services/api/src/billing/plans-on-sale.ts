import { Logger } from '@nestjs/common';
import { INTELLIGENCE_PLANS, type IntelligencePlan } from '@startova/types';
import { BILLING_ITEMS, type BillingItem } from './billing.catalog';

/**
 * Which Intelligence plans can be bought: `INTELLIGENCE_PLANS_ON_SALE`, a list
 * of `basic` and `gold`. Empty, the default, sells what was sold before them:
 * the passes of 1 to 168 days, and Learning alone. Opening a plan ends the
 * sale of those; nobody who has one loses it. Emptying the list goes back.
 *
 * Premium cannot be opened here: its AI chat, credit and recharge do not
 * exist yet, and nobody may pay for them before they do.
 */
type PlanOnSale = 'basic' | 'gold';
const CAN_OPEN: ReadonlySet<string> = new Set<PlanOnSale>(['basic', 'gold']);
const warned = new Set<string>();

export function plansOnSale(env: NodeJS.ProcessEnv = process.env): ReadonlySet<PlanOnSale> {
  const open = new Set<PlanOnSale>();
  for (const word of (env.INTELLIGENCE_PLANS_ON_SALE ?? '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean)) {
    if (CAN_OPEN.has(word)) open.add(word as PlanOnSale);
    else if (!warned.has(word)) {
      warned.add(word);
      new Logger('PlansOnSale').warn(`INTELLIGENCE_PLANS_ON_SALE: "${word}" cannot be put on sale and is ignored.`);
    }
  }
  return open;
}

/** The three plans as a page shows them, or none while the earlier passes are sold. */
export function intelligencePlans(env: NodeJS.ProcessEnv = process.env): Array<IntelligencePlan & { state: 'on_sale' | 'coming' }> {
  const open = plansOnSale(env);
  if (open.size === 0) return [];
  return INTELLIGENCE_PLANS.map((p) => ({ ...p, state: open.has(p.key as PlanOnSale) ? 'on_sale' : 'coming' }));
}

/** Whether a NEW purchase of this item may be made. */
export function isOffered(item: BillingItem, env: NodeJS.ProcessEnv = process.env): boolean {
  const open = plansOnSale(env);
  if (open.size === 0) return item.offered;
  return INTELLIGENCE_PLANS.some((p) => p.id === item.id && open.has(p.key as PlanOnSale));
}

export function offeredItems(env: NodeJS.ProcessEnv = process.env): BillingItem[] {
  return BILLING_ITEMS.filter((i) => isOffered(i, env));
}

/** Where a locked lesson sends somebody: Learning alone, or the plans that include it. */
export function learningUpgradeHref(env: NodeJS.ProcessEnv = process.env): string {
  return plansOnSale(env).size === 0 ? '/checkout?item=learning_monthly' : '/intelligence/plans';
}

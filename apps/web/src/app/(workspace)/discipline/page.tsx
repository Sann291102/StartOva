import { ChangingRules } from '@/components/discipline/ChangingRules';
import { RulesLine } from '@/components/discipline/RulesLine';
import { SessionBudgetCard } from '@/components/discipline/SessionBudgetCard';
import { PageHeader } from '@startova/ui';

export const metadata = { title: "Today's limits — StartOva" };

/**
 * Discipline session — the read-only view of the limits the trader set for
 * today and what is left of each.
 *
 * Server component wrapping the client card, matching `/notifications`. The
 * card owns its own data fetch and starts the discipline store itself, so this
 * route works whether or not the app shell has already started it.
 *
 * The rules are set once and hold every trading day. They can be changed here, but
 * a looser rule starts on the next trading day: a limit you can raise at the
 * moment it binds is not a limit. Going past one costs a written reason on the
 * order path instead.
 */
export default function DisciplinePage() {
  return (
    <div className="flex flex-col gap-5 px-5 pb-10 max-[760px]:px-4">
      <PageHeader title="Today's limits" context="Your rules, and what is used of them today." className="!pb-0" />
      <RulesLine />
      <SessionBudgetCard className="max-w-[560px]" />
      <ChangingRules />
      <p className="max-w-[560px] text-[12px] text-muted">
        You set these rules for yourself. StartOva keeps them and shows them back to you. It never sets them for you, and never suggests what to trade.
      </p>
    </div>
  );
}

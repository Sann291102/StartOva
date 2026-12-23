/**
 * The operator console's navigation, split into two HONEST groups.
 *
 * WHY TWO GROUPS
 *
 * A source-level parity audit (2026-08-12) found that the six working admin
 * surfaces migrated out of `apps/web/src/app/admin` were live and wired, but
 * four of them (`/ai`, `/cognition`, `/orders`, `/system`) had been dropped
 * from the sidebar — reachable only by typing the URL — while the sidebar
 * instead advertised eight not-yet-built modules. That inverted the truth: it
 * hid what works and promised what doesn't.
 *
 * `WORKING_NAV` is the reachable, wired surface. Everything in it renders real
 * data through `/api/proxy/*`. `SCAFFOLDED_NAV` is the planned taxonomy — each
 * route exists but renders `UnavailableState` ("Not built yet", naming the
 * upstream feed it is waiting on). Keeping them as separate lists is
 * deliberate: the sidebar labels the second group as planned, so an operator
 * is never misled into thinking a stub is a feature,
 * and nobody edits this file to "add a module" without seeing which half it
 * belongs in.
 *
 * Do NOT move a route from SCAFFOLDED to WORKING until its page actually reads
 * live data. The placeholder state is the honest signal that the work is not
 * done.
 */
export interface AdminNavItem {
  href: string;
  label: string;
  description: string;
}

/**
 * The wired, working surfaces — migrated verbatim from the old
 * `apps/web/src/app/admin` and reading real data via the standalone proxy.
 * Order is operator-workflow, not alphabetical: overview first, then the AI /
 * cognition surfaces, then knowledge, then the operational (orders) and
 * platform (users/system) views.
 */
export const WORKING_NAV: AdminNavItem[] = [
  { href: '/', label: 'Dashboard', description: 'System overview — traffic, AI network activity, health, top agents.' },
  { href: '/ai', label: 'AI & Sentinel', description: 'AI cost/latency by agent, run history, the live Sentinel agent orbit.' },
  { href: '/cognition', label: 'Perceptors & Neural', description: 'The four-layer cognition network — perceptors, learned weights, proposals.' },
  { href: '/knowledge', label: 'Knowledge Management', description: 'The engineering knowledge vault — tree, graph, recent changes (live).' },
  { href: '/lab', label: 'Agent Lab', description: 'What the agents are observing, why they did or did not act, and whether the Lab may run.' },
  { href: '/orders', label: 'Orders / OMS', description: 'Order flow, fills, rejects and trade stats across all users.' },
  { href: '/agent-trades', label: 'Agent Trades', description: 'Which agent is trading now, who found, approved and placed each paper trade, and why others were refused. Owner and admins only.' },
  { href: '/paper-book', label: 'Agent Paper Book', description: 'The zone agent: its paper positions with levels, closed paper trades, and results per stock and per evidence check. Owner and admins only.' },
  { href: '/intelligence-chart', label: 'Intelligence Chart', description: 'One stock on 5-minute candles with every structure overlay and its price (zones, gaps, breaks, sweeps, VWAP) and the zone agent\'s paper trades with entry, stop and target. Owner and admins only.' },
  { href: '/intelligence-access', label: 'Intelligence Access', description: 'Who can open StartOva Intelligence and why. Grant or revoke it for one customer, with a reason and an expiry; every change is audited.' },
  { href: '/intelligence-ops', label: 'Intelligence Operations', description: 'Is Intelligence running: the scan, its passes and their timings, live push, customer pins, and what is left of the retired customer Sentinel workspace (row counts and the carry-over preview). Read only.' },
  { href: '/learning-platform', label: 'Learning Quality', description: 'Learning questions, per template: how learners did (answers, accuracy by difficulty) and how the generator does through the quality gate, with a sample question and its answer. Read only.' },
  { href: '/execution', label: 'Execution & Why Not Trading', description: 'The timers, the gate that refused each setup, the live profiles and open positions — for both executors.' },
  { href: '/system', label: 'Users / System', description: 'Users, admin grants, audit trail, API health and route latency.' },
  { href: '/audit', label: 'Audit & Compliance', description: 'Every authentication event and every privileged operator action.' },
  { href: '/email-templates', label: 'Email Templates', description: 'Preview the 15 branded emails, test-send to yourself, and see delivery health.' },
];

/**
 * The planned modules. Each route is scaffolded (routing, auth, nav) but its
 * page renders `UnavailableState` — no data, no sample numbers. These are NOT
 * implemented and must not be made to look like they are.
 */
export const SCAFFOLDED_NAV: AdminNavItem[] = [
  { href: '/health', label: 'Engine Health', description: 'Agent status, queue depth, latency, memory, model usage, errors.' },
  { href: '/agents', label: 'Agent Management', description: 'What a per-agent console could hold. The roster is compiled in and the gates are boot-time env vars, so there is nothing to write yet — the page says so.' },
  { href: '/reasoning', label: 'Reasoning Inspector', description: 'Full reasoning trace — agent votes, confidence, evidence, citations.' },
  { href: '/rules', label: 'TradingView Rule Management', description: 'Learned rules, approval workflow, rollback, version history.' },
  { href: '/observability', label: 'Observability', description: 'API health, Dhan bridge, market-data pipeline, Redis, PostgreSQL, pgvector.' },
];

/**
 * Kept as a single flat export too, for any consumer that just needs "every
 * nav route" (e.g. a link audit). The two grouped lists above are what the
 * sidebar renders.
 */
export const ADMIN_NAV: AdminNavItem[] = [...WORKING_NAV, ...SCAFFOLDED_NAV];

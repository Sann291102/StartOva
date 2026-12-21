'use client';

/**
 * What Sentinel does, as it is actually built.
 *
 * Binding rule, inherited from the landing page: nothing that has not been
 * built may be described as though it ships today, and every figure traces to
 * something real. The counts below come from the seeded concept ontology and
 * the citation corpus, not from marketing.
 *
 * Anything genuinely not built yet is stated as such rather than omitted — a
 * buyer discovering the gap after paying is the outcome this avoids.
 *
 * PR D (2026-12-21): the customer Sentinel workspace was retired, so the
 * personal features it carried (your own strategy watched, behaviour
 * observation, strategy backtests, watch alerts) are no longer offered and
 * are no longer listed. What remains is what StartOva Intelligence shows.
 */
const FEATURES: { title: string; body: string }[] = [
  {
    title: 'A continuous watch, not a refresh button',
    body: 'Sentinel sweeps live candles for the instruments on your board throughout the session. A setup that forms and resolves between two glances still happened, and is still recorded.',
  },
  {
    title: 'Trap and structure detection',
    body: 'Bull traps, fake breakouts, liquidity sweeps and failed breakdowns — evaluated against market structure, where a sweep is defined by the close rather than the wick.',
  },
  {
    title: 'An eight-factor risk radar',
    body: 'Volatility, momentum, trap probability, structure and exposure scored together into a composite read, with every contributing factor legible on its own.',
  },
  {
    title: 'Reasoning you can audit',
    body: 'Two independent engines reason over a citable knowledge base of 66 market concepts and 273 semantic relations. A verdict that cannot cite what it used is dropped, not flagged.',
  },
];

/** Stated plainly, because a buyer finding these out afterwards is worse. */
const NOT_INCLUDED = [
  'Sentinel never places, modifies or cancels an order, and is never a gate in the order flow.',
  'No buy, sell, entry, target or stop is ever issued — the vocabulary is enforced on the output, not just requested in a prompt.',
  'It is not a signal service, and it does not predict prices.',
];

export function FeatureList() {
  return (
    <div className="space-y-6">
      <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <div key={f.title} className="flex gap-3">
            <span
              className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-purple"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-text">{f.title}</p>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">{f.body}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-border bg-card p-4">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">
          What Sentinel is not
        </p>
        <ul className="mt-2.5 space-y-1.5">
          {NOT_INCLUDED.map((n) => (
            <li key={n} className="text-[12px] leading-relaxed text-muted">
              {n}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}


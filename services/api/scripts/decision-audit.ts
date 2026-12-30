import { PrismaClient } from '@prisma/client';
import { DECISION_CLASSES, istClock, type AuditSummary } from '../src/decision-audit/decision-audit';
import { DecisionAuditService, type AuditedDecision } from '../src/decision-audit/decision-audit.service';
import type { PrismaService } from '../src/prisma/prisma.service';

/**
 * The audit of the paper agents for one or more days, as a page of text. It only reads.
 *
 *   npm run decisions:audit -w @startova/api -- 2026-12-24
 *   npm run decisions:audit -w @startova/api -- 2026-12-23 2026-12-24 --trades
 */
const days = process.argv.slice(2).filter((a) => /^20\d{2}-\d{2}-\d{2}$/.test(a)), trades = process.argv.includes('--trades');

function print(name: string, s: AuditSummary, decisions: AuditedDecision[]): void {
  console.log(`\n### ${name}\n\n${s.decisions} decisions. Taken: ${s.executed.long} long, ${s.executed.short} short. Refused: ${s.refused.long} long, ${s.refused.short} short. Last entry ${s.lastEntry ? istClock(s.lastEntry) : 'none'}. Result: long ${s.pnl.long}, short ${s.pnl.short}.\n`);
  console.log('| Class | Decisions |\n|---|---|');
  for (const [k, n] of Object.entries(s.classes)) console.log(`| ${DECISION_CLASSES[k as keyof typeof DECISION_CLASSES]} | ${n} |`);
  console.log('\n| From | Long taken | Short taken | Long refused | Short refused | NIFTY read | From its open |\n|---|---|---|---|---|---|---|');
  for (const b of s.buckets) console.log(`| ${b.from} | ${b.longTaken} | ${b.shortTaken} | ${b.longRefused} | ${b.shortRefused} | ${b.market ?? 'not known'} | ${b.fromOpenPct === null ? '' : `${b.fromOpenPct}%`} |`);
  if (s.checks.length) console.log('\n| Check on the trades taken | Gates | Long: agreed / disagreed | Short: agreed / disagreed |\n|---|---|---|---|');
  for (const c of s.checks) console.log(`| ${c.label} | ${c.gating ? 'yes' : 'no'} | ${c.long.pass} / ${c.long.fail} | ${c.short.pass} / ${c.short.fail} |`);
  console.log(`\nRefused by: ${s.refusals.map((r) => `${r.id} ${r.count} (first ${istClock(r.first)})`).join(', ') || 'nothing'}.`);
  console.log(`Trades most recorded evidence spoke against: ${s.without.removed}, result ${s.without.pnlOfRemoved}. The other ${s.without.kept}: ${s.without.pnlOfKept}.`);
  if (!trades) return;
  console.log('\n| Time | Symbol | View | Class | Result | R | Exit | Because |\n|---|---|---|---|---|---|---|---|');
  for (const d of decisions.filter((x) => x.executed)) console.log(`| ${istClock(d.at)} | ${d.contract ?? d.symbol} | ${d.direction} | ${d.class} | ${d.result?.pnl ?? ''} | ${d.result?.r?.toFixed(2) ?? ''} | ${d.result?.exitReason ?? ''} | ${d.because.join('; ').replace(/\|/g, '/')} |`);
}

async function main() {
  if (!days.length) throw new Error('Name a day, for example 2026-12-24');
  const prisma = new PrismaClient();
  try {
    for (const day of days) {
      const a = await new DecisionAuditService(prisma as unknown as PrismaService).day(day);
      console.log(`\n## ${day}\n\n${a.marketBars} bars of ${a.market} on this day.${a.missing.length ? ` Missing: ${a.missing.join('. ')}.` : ''}`);
      print('Zone agent (stocks)', a.zone.summary, a.zone.decisions);
      print('Index agent (options)', a.index.summary, a.index.decisions);
    }
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });

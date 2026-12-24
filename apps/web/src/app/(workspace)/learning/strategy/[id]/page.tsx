import { notFound } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { KeyValue, Section, UiLink } from '@startova/ui';
import { Shape, UseIt } from '@/components/learning/new/Strategies';
import { getAllIds, getEntry } from '@/lib/learning/catalog';
import type { Strategy } from '@/lib/learning/types';

/** One article of the content library (board "Strategy"), written into the page when the site is built. */
export function generateStaticParams() {
  return getAllIds().map((id) => ({ id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const entry = getEntry((await params).id);
  return { title: entry ? `${entry.name}, StartOva Learning` : 'Learning, StartOva' };
}

const isStrategy = (entry: NonNullable<ReturnType<typeof getEntry>>): entry is Strategy => 'legs' in entry;

/** "moderately-bullish" in the head of an article is "Moderately bullish" on the page. */
const plain = (t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`.replace(/(\w)-(\w)/g, '$1 $2');
/** The name stands above the text already. */
const textOf = (body: string) => body.replace(/^\s*# [^\n]*\n/, '');

const PROSE = [
  'text-[16px] leading-[1.6]',
  '[&_h1]:pb-1 [&_h1]:pt-3 [&_h1]:text-[20px] [&_h1]:font-bold [&_h2]:pb-1 [&_h2]:pt-5 [&_h2]:text-[18px] [&_h2]:font-semibold [&_h3]:pb-1 [&_h3]:pt-3 [&_h3]:text-[16px] [&_h3]:font-semibold',
  '[&_p]:pb-3 [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:py-0.5',
  '[&_code]:rounded-tag [&_code]:bg-hover [&_code]:px-1 [&_code]:text-[14px] [&_pre]:mb-3 [&_pre]:overflow-x-auto',
  '[&_table]:mb-3 [&_table]:w-full [&_table]:text-left [&_table]:text-[13px] [&_th]:border-b [&_th]:border-border2 [&_th]:py-1.5 [&_th]:pr-3 [&_th]:font-semibold [&_td]:border-b [&_td]:border-border [&_td]:py-1.5 [&_td]:pr-3 [&_td]:align-top',
  '[&_a]:text-accent [&_blockquote]:mb-3 [&_blockquote]:border-l-[3px] [&_blockquote]:border-accent [&_blockquote]:px-3.5 [&_blockquote_p:last-child]:pb-0',
].join(' ');

export default async function StrategyPage({ params }: { params: Promise<{ id: string }> }) {
  const entry = getEntry((await params).id);
  if (!entry) notFound();
  const strategy = isStrategy(entry) ? entry : null;
  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24" data-testid="strategy-article">
      <div className="pb-1.5 pt-3.5"><UiLink href="/learning/strategies" className="inline-block py-1 text-[12px] text-accent hover:underline">Strategies</UiLink></div>
      <div className="flex flex-wrap gap-x-8 gap-y-6">
        <div className="min-w-0 max-w-full flex-[999_1_560px]">
          <article className="flex max-w-[72ch] flex-col gap-3.5">
            <h1 className="text-[28px] font-bold leading-9 max-[760px]:text-[22px] max-[760px]:leading-8">{entry.name}</h1>
            <p className="text-[16px] leading-[1.6]">{entry.summary}</p>
            {strategy && <figure className="max-w-[420px]"><Shape legs={strategy.legs} name={strategy.name} /><figcaption className="pt-1 text-[12px] text-muted">The shape of its result at expiry, price from left to right. A drawing without figures.</figcaption></figure>}
            <div className={`${PROSE} max-w-full overflow-x-auto`}>
              {/* Links inside the articles are paths of the library and lead nowhere here, so only web addresses stay links. */}
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ children, href }) => (href?.startsWith('https://') ? <a href={href} rel="noreferrer noopener" target="_blank">{children}</a> : <span>{children}</span>) }}>{textOf(entry.body)}</ReactMarkdown>
            </div>
            <p className="text-[12px] text-muted">It describes how a structure behaves. It is not a recommendation, not a signal and not advice for you.</p>
          </article>
        </div>
        <aside className="flex min-w-0 max-w-full flex-[1_1_330px] flex-col gap-5">
          {strategy && (
            <>
              <UseIt strategy={{ id: strategy.id, name: strategy.name, category: strategy.category, tier: strategy.tier, summary: strategy.summary, legs: strategy.legs }} />
              <Section title="At a glance">
                <KeyValue items={[
                  { label: 'Outlook it expresses', value: plain(strategy.outlook) },
                  { label: 'Opens with', value: strategy.net === 'credit' ? 'A credit' : strategy.net === 'debit' ? 'A debit' : 'No net cost' },
                  { label: 'Best case', value: strategy.maxProfit }, { label: 'Worst case', value: strategy.maxLoss }, { label: 'Breakeven', value: strategy.breakeven },
                  ...Object.entries(strategy.greeks).map(([k, v]) => ({ label: `${k.charAt(0).toUpperCase()}${k.slice(1)}`, value: plain(v) })),
                ]} />
              </Section>
            </>
          )}
          <Section title="Read first"><UiLink href="/learning/lessons/options-basics" className="block py-1 text-[13px] text-accent hover:underline">Options fundamentals</UiLink><UiLink href="/learning/lessons/risk-advanced" className="block py-1 text-[13px] text-accent hover:underline">Expectancy, drawdown and losing streaks</UiLink></Section>
        </aside>
      </div>
    </div>
  );
}

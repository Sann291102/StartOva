import { PageHeader, Section, Tag, UiLink } from '@startova/ui';

export const metadata = { title: 'Community — StartOva' };

const HOLDS = [
  ['Trader discussions', 'By stock and by market session'], ['Strategy threads', 'Linked to your saved strategies'], ['Learning discussions', 'Attached to a lesson or concept'],
  ['Shared research', 'From your Research notes'], ['Intelligence readings', 'Only the ones you choose to share'], ['Rules first', 'Reporting and moderation open before any post'],
] as const;
const WORKS = [['/learning', 'Learning', 'Lessons with real progress'], ['/intelligence', 'Intelligence', 'Live market structure'], ['/research', 'Research', 'Company data and notes'], ['/news', 'News', 'Newswire, by stock']] as const;
const card = 'rounded-card border border-border bg-card px-[18px] py-4 text-[14px]';

/** Nothing of it exists yet, on the page or on the server, and the page says so (board "Community"). No post is ever made up. */
export default function CommunityPage() {
  return (
    <div className="px-5 pb-10 text-text max-[760px]:px-4 max-[760px]:pb-24">
      <PageHeader title="Community" context="Not built yet" />
      <div className="grid gap-x-8 gap-y-6 min-[1000px]:grid-cols-[minmax(0,1fr)_330px]">
        <div className="flex min-w-0 flex-col gap-5">
          <p className="max-w-[560px] text-[18px] leading-7">Where StartOva traders will compare notes: on strategies, on what Intelligence found, and on what they are learning.</p>
          <Section title="What it will hold">
            <ul className="grid gap-3 min-[620px]:grid-cols-2 min-[1200px]:grid-cols-3">{HOLDS.map(([title, text]) => <li key={title} className={card}><b>{title}</b><p className="text-[12px] text-muted">{text}</p></li>)}</ul>
          </Section>
          <Section title="How a discussion will look">
            <div className={card}>
              <b className="text-muted">How do you read a long lower wick on NIFTY Bank?</b>
              <p className="pb-2.5 text-[12px] text-muted">Layout only. No real people or posts are shown.</p>
              <div aria-hidden="true" className="flex flex-col gap-2 pb-3"><span className="h-2 w-[92%] rounded-full bg-border2" /><span className="h-2 w-[70%] rounded-full bg-border2" /></div>
              <span className="flex gap-1.5"><Tag>Reply</Tag><Tag>Follow</Tag><Tag>Report</Tag></span>
            </div>
          </Section>
        </div>
        <Section title="What works today">
          <ul className="flex flex-col gap-3 text-[13px]">{WORKS.map(([href, title, text]) => <li key={href}><UiLink href={href} className="text-accent hover:underline">{title}</UiLink><span className="block text-[12px] text-muted">{text}</span></li>)}</ul>
        </Section>
      </div>
    </div>
  );
}

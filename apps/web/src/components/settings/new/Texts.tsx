import type { ReactNode } from 'react';
import { KeyValue, Section, Tag, UiLink, buttonClasses } from '@startova/ui';
import { AskTara } from './AskTara';
import type { LegalDocument } from '../legal-documents';
import { LEGAL_DOCUMENTS } from '../legal-documents';
import { Line, SettingsPage } from './parts';

const link = (href: string, text: string) => <UiLink href={href} className="text-accent hover:underline">{text}</UiLink>;

/** What each page does and where it stops. Written from what is built, never from what is wished for. */
const PAGES: ReadonlyArray<[href: string, name: string, does: string, stops: string]> = [
  ['/dashboard', 'Home', 'The day at a glance', 'Prices only while the feed answers'],
  ['/markets', 'Markets', 'Lists, map, performance, scans', 'Long ranges need stored history'],
  ['/trade', 'Trade', 'Charts and paper orders', 'No live broker orders, no depth'],
  ['/portfolio', 'Portfolio', 'Your paper account', 'Paper money only'],
  ['/intelligence', 'Intelligence', 'Structure with its evidence', 'Never says buy or sell'],
  ['/research', 'Research', 'One company in depth', 'No statements source yet'],
  ['/news', 'News', 'Newswire, by stock', 'Headlines and summaries, not the full story'],
  ['/calendar', 'Calendar', 'Board meetings from the exchange', 'No economic releases'],
  ['/learning', 'Learning', 'Lessons, quizzes, strategies', 'Education, not advice'],
  ['/notifications', 'Alerts', 'Messages and your own price alerts', 'Price and move of the day only'],
  ['/backtesting', 'Backtesting', 'A rule on past candles', 'Simulated, one stock at a time'],
  ['/community', 'Community', 'Planned', 'Not built yet'],
];

export function HowToUse() {
  const steps: Array<[string, ReactNode]> = [
    ['Set your defaults.', <>{link('/settings/appearance', 'Appearance')} and {link('/settings/trading', 'Trading')}.</>],
    ['Set your own limits.', <>Open {link('/discipline', "Today's limits")}.</>],
    ['Place a paper order.', <>Open {link('/trade', 'Trade')} and use the ticket.</>],
    ['Open Intelligence.', <>See {link('/intelligence', 'how the market is structured')} and why.</>],
  ];
  const cell = 'border-b border-border py-2 pr-4 align-top';
  return (
    <SettingsPage title="How to use" lead="What each page does, and where it stops.">
      <Section title="Getting started"><ol className="flex list-decimal flex-col gap-2 pl-5">{steps.map(([what, how]) => <li key={what} className="[&_a]:underline"><b>{what}</b> {how}</li>)}</ol></Section>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-left text-[13px]">
          <caption className="sr-only">What each page does, and where it stops</caption>
          <thead className="text-[12px] text-muted"><tr>{['Page', 'What it does', 'Where it stops'].map((h) => <th key={h} scope="col" className="border-b border-border2 py-1.5 pr-4 font-medium">{h}</th>)}</tr></thead>
          <tbody>{PAGES.map(([href, name, does, stops]) => <tr key={href}><th scope="row" className={`${cell} font-normal`}>{link(href, name)}</th><td className={cell}>{does}</td><td className={cell}>{stops}</td></tr>)}</tbody>
        </table>
      </div>
      <Section title="Keyboard"><KeyValue columnWidth={260} items={[['Search', 'Ctrl K'], ['Shortcuts', '?'], ['Next thing on the page', 'Tab, Enter'], ['Close a window', 'Esc']].map(([label, value]) => ({ label, value }))} /></Section>
    </SettingsPage>
  );
}

const SUPPORT = process.env.NEXT_PUBLIC_SUPPORT_EMAIL;

export function Help() {
  const open = (href: string, name: string) => <UiLink href={href} className={buttonClasses({ variant: 'outline' })}>Open<span className="sr-only"> {name}</span></UiLink>;
  return (
    <SettingsPage title="Help" lead="Where to look, and how to reach a person.">
      <div>
        <Line title="How to use StartOva" text="What each page does">{open('/settings/how-to-use', 'How to use')}</Line>
        <Line title="Ask Tara" text="Questions about the page you are on"><AskTara /></Line>
        <Line title="Learning" text="About trading itself">{open('/learning', 'Learning')}</Line>
        <Line title="Contact support" text={SUPPORT ? <>Write to <a href={`mailto:${SUPPORT}`} className="text-accent hover:underline">{SUPPORT}</a> from the address of your account.</> : 'There is no support address yet. When there is, it shows here.'}>{!SUPPORT && <Tag>Not available</Tag>}</Line>
        <Line title="Report a problem" text="Say what you did and what you saw. For an order, include its name and time from Portfolio, Orders.">{!SUPPORT && <Tag>Not available</Tag>}</Line>
        <Line title="System status" text="There is no public status page. A page tells you when its own source is down."><Tag>Not available</Tag></Line>
      </div>
    </SettingsPage>
  );
}

export function Legal() {
  const drafts = LEGAL_DOCUMENTS.filter((d) => !d.reviewed).length;
  return (
    <SettingsPage title="Legal" lead="The documents that govern your use of StartOva.">
      {drafts > 0 && <p className="rounded-control bg-amber-bg px-3 py-2.5 text-[13px] text-amber">{drafts === LEGAL_DOCUMENTS.length ? 'None of these has been reviewed by a lawyer yet. Each is a draft.' : `${drafts} of these are drafts that no lawyer has reviewed yet.`}</p>}
      <div>{LEGAL_DOCUMENTS.map((d) => <Line key={d.slug} title={d.title} text={d.summary}>{!d.reviewed && <Tag>Draft</Tag>}<UiLink href={`/settings/legal/${d.slug}`} className={buttonClasses({ variant: 'outline' })}>Read<span className="sr-only"> {d.title}</span></UiLink></Line>)}</div>
    </SettingsPage>
  );
}

export function LegalText({ doc }: { doc: LegalDocument }) {
  return (
    <SettingsPage title={doc.title} lead={doc.summary}>
      <UiLink href="/settings/legal" className="self-start text-[12px] text-accent hover:underline">All documents</UiLink>
      {!doc.reviewed && <p className="max-w-[640px] rounded-control bg-amber-bg px-3 py-2.5 text-[13px] text-amber">Draft, not reviewed by a lawyer. It describes how StartOva works.</p>}
      <article className="flex max-w-[640px] flex-col gap-5">
        {doc.body.map((s, i) => <section key={s.heading}><h3 className="pb-1.5 text-[17px] font-semibold">{/^\d/.test(s.heading) ? s.heading : `${i + 1}. ${s.heading}`}</h3>{s.paragraphs.map((p) => <p key={p.slice(0, 60)} className="pb-2 leading-6">{p}</p>)}</section>)}
      </article>
    </SettingsPage>
  );
}

export function About() {
  const build = [['Version', process.env.NEXT_PUBLIC_APP_VERSION], ['Commit', process.env.NEXT_PUBLIC_GIT_SHA], ['Built', process.env.NEXT_PUBLIC_BUILD_TIME], ['Environment', process.env.NEXT_PUBLIC_ENVIRONMENT ?? process.env.NODE_ENV]] as const;
  return (
    <SettingsPage title="About" lead="What this build is, and what it is made of.">
      <p>Autonomous market research and paper execution for Indian markets. Every order is paper. Nothing here is investment advice.</p>
      <Section title="Build"><KeyValue items={build.map(([label, value]) => ({ label, value: value || 'Not set for this build' }))} /></Section>
      <Section title="Licences"><p>Next.js, React, NestJS, TanStack Query, Zustand, Tailwind CSS and Framer Motion (MIT). lightweight-charts and Prisma (Apache-2.0). Charts by Vela, with its credit wherever its charts appear. This is not the full list.</p></Section>
      <Section title="Documents"><p className="flex flex-wrap gap-x-4 gap-y-1.5">{LEGAL_DOCUMENTS.map((d) => <span key={d.slug}>{link(`/settings/legal/${d.slug}`, d.title)}</span>)}</p></Section>
      <Section title="Release notes"><p>There is no list of changes in the app yet.</p></Section>
    </SettingsPage>
  );
}

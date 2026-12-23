import Link from 'next/link';
import { Card, cn } from '@startova/ui';
import { LEGAL_DOCUMENTS, type LegalBlock, type LegalDocument } from '@/lib/legal/documents';
import { PublicFrame } from '@/components/public/PublicFrame';

/**
 * One legal document (board Legal-Public). The words live in
 * lib/legal/documents.ts and are not touched here. Every section has a fixed id,
 * so a link such as /legal/privacy#your-rights keeps working.
 */
function Block({ block }: { block: LegalBlock }) {
  switch (block.kind) {
    case 'p':
      return <p>{block.text}</p>;
    case 'ul':
      return <ul className="list-disc space-y-1.5 pl-[18px]">{block.items.map((item) => <li key={item}>{item}</li>)}</ul>;
    case 'table':
      return (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] border-separate border-spacing-0 text-left text-[13px] leading-normal">
            <thead><tr>{block.head.map((h) => <th key={h} scope="col" className="border-b border-border2 py-2 pr-3 text-[12px] font-medium text-muted">{h}</th>)}</tr></thead>
            <tbody>
              {block.rows.map((row) => (
                <tr key={row.join('|')}>{row.map((cell, i) => <td key={i} className={cn('border-b border-border py-2 pr-3 align-top', i === 0 && 'font-semibold')}>{cell}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'note':
      // An open point is shown in amber: a reader must be able to find it.
      return block.tone === 'outstanding' ? <Card look="alert"><b>Outstanding.</b> {block.text}</Card> : <p className="border-l-[3px] border-border2 pl-3.5 text-muted">{block.text}</p>;
  }
}

export function LegalDocumentView({ doc }: { doc: LegalDocument }) {
  return (
    <PublicFrame>
      <div className="mx-auto flex max-w-[1240px] flex-wrap gap-x-10 gap-y-6 px-8 pb-8 pt-6">
        <nav aria-label="Documents" className="flex-[0_0_200px] max-[760px]:basis-full">
          {LEGAL_DOCUMENTS.map((d) => (
            <Link key={d.slug} href={`/legal/${d.slug}`} aria-current={d.slug === doc.slug ? 'page' : undefined} className={cn('flex min-h-[32px] items-center rounded-control px-2.5 py-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]', d.slug === doc.slug ? 'bg-accent-bg font-semibold text-accent' : 'hover:bg-hover')}>{d.title}</Link>
          ))}
        </nav>
        <div className="min-w-0 flex-[1_1_420px] max-[760px]:basis-full">
          <h1 className="text-[28px] font-bold leading-9">{doc.title}</h1>
          <p className="pb-3 text-[13px] text-muted">Effective {doc.effectiveDate}</p>
          <article className="flex max-w-[72ch] flex-col gap-3 text-[15px] leading-[1.65]">
            <Card look="alert">Not legal advice, and not reviewed by a lawyer. This document was written from what the platform actually does and from published regulatory sources. {doc.pendingReview}</Card>
            <p>{doc.summary}</p>
            {doc.sections.map((section) => (
              <section key={section.id} id={section.id} className="flex scroll-mt-4 flex-col gap-3 pt-2">
                <h2 className="text-[17px] font-semibold">{section.heading}</h2>
                {section.blocks.map((block, i) => <Block key={i} block={block} />)}
              </section>
            ))}
          </article>
        </div>
      </div>
    </PublicFrame>
  );
}

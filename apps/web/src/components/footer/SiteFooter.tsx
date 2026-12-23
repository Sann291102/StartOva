import Link from 'next/link';
import { cn } from '@startova/ui';
import { FOOTER_GROUPS, FOOTER_RISK_NOTICE, FOOTER_TRUST_NOTE } from '@/lib/footer/links';

/** The foot of every public page: the risk notice first, then where to go. The links live in lib/footer/links.ts. */
export function SiteFooter() {
  return (
    <footer role="contentinfo" className="flex flex-wrap gap-x-5 gap-y-2 border-t border-border px-8 py-5 text-[13px] text-text">
      <div className="flex-[1_1_300px]">
        <p>{FOOTER_RISK_NOTICE}</p>
        <p className="pt-2 text-muted">{FOOTER_TRUST_NOTE}</p>
      </div>
      <nav aria-label="Footer" className="contents">
        {FOOTER_GROUPS.map((group) => {
          const legal = group.id === 'legal';
          return (
            <div key={group.id} className={legal ? 'flex-[0_1_320px]' : 'flex-[0_1_150px]'}>
              <b id={`footer-${group.id}`}>{group.heading}</b>
              <ul aria-labelledby={`footer-${group.id}`} className={cn(legal && 'columns-2')}>
                {group.links.map((link) => (
                  <li key={link.label}><Link href={link.href} className="block rounded-tag py-1 text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">{link.label}</Link></li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>
    </footer>
  );
}

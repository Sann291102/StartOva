import { useId, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** The section's heading, rendered as an `h2`. */
  title: ReactNode;
  /** Quiet context beside the title: a count, a time, where the numbers come from. */
  meta?: ReactNode;
  /** Right-aligned controls or links. */
  actions?: ReactNode;
  /** Draw the hairline above the section (default true). Turn it off for the first section on a page. */
  divider?: boolean;
}

/**
 * Section: a titled part of a page that sits directly on the canvas.
 *
 * The "one terminal, few boxes" direction (audit 2026-12-22, §9.2): sections
 * are separated by a 1px hairline and vertical rhythm, not wrapped in a card.
 * A card is for something that has to be isolated (an order ticket, a
 * checkout, an alert); a section of a page is not that.
 *
 * Renders `<section aria-labelledby>` with an `h2`, so the page outline and
 * screen-reader landmarks stay what they were with titled cards.
 */
export function Section({ title, meta, actions, divider = true, className, children, ...props }: SectionProps) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className={cn('min-w-0', divider && 'border-t border-border pt-4', className)}
      {...props}
    >
      <div className="mb-2.5 flex min-h-[24px] flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={headingId} className="text-[14px] font-semibold leading-tight text-text">
          {title}
        </h2>
        {meta != null && <span className="text-[12px] text-muted">{meta}</span>}
        {actions != null && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

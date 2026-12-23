import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DepthTab } from './DepthTab';

/** Visible text only: class names and inline styles may hold digits. */
function visibleText(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

describe('DepthTab', () => {
  const text = visibleText(renderToStaticMarkup(<DepthTab />));

  it('says that market depth is not available', () => {
    expect(text).toContain('Market depth is not available');
  });

  it('shows no number, because StartOva receives no order book to read one from', () => {
    expect(text).not.toMatch(/\d/);
  });
});

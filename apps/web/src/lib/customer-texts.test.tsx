import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import BacktestingPage from '@/app/(workspace)/backtesting/page';

const SRC = fileURLToPath(new URL('..', import.meta.url));

function screens(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return screens(full);
    return e.name.endsWith('.tsx') && !e.name.endsWith('.test.tsx') ? [full] : [];
  });
}

/** An environment variable that is written out rather than read through `process.env`. */
const WRITTEN_CONFIG_NAME = /(?<!process\.env\.)\b(?:NEXT_PUBLIC_[A-Z_]+|[A-Z]+(?:_[A-Z]+)*_(?:API_KEY|CLIENT_ID|CLIENT_SECRET|SERVICE_TOKEN))\b/;

describe('customer texts', () => {
  it('no screen prints the name of a configuration setting', () => {
    const offenders = screens(SRC)
      .filter((f) => {
        const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        return WRITTEN_CONFIG_NAME.test(code);
      })
      .map((f) => relative(SRC, f).split(sep).join('/'));
    expect(offenders).toEqual([]);
  });

  it('Backtesting says there is no screen yet, and does not deny the engine on the server', () => {
    const text = renderToStaticMarkup(<BacktestingPage />).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('You cannot run a backtest from the website yet');
    expect(text).not.toMatch(/no backtesting engine/i);
    expect(text).not.toMatch(/repository|UserStrategy/);
  });
});

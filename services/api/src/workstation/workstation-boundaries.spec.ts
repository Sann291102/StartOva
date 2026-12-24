import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Structural guarantees of the StartOva Intelligence code (ADR-002, CLAUDE.md
 * "AI never acts"): read from the source itself, so a later change that adds
 * a path to orders or a broker fails here.
 */
const DIR = __dirname;
const sources = readdirSync(DIR)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
  .map((f) => ({ file: f, text: readFileSync(join(DIR, f), 'utf8') }));

function imports(text: string): string[] {
  return [...text.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
}

describe('workstation boundaries', () => {
  it('reads its own sources', () => {
    expect(sources.map((s) => s.file)).toEqual(expect.arrayContaining(['evidence-record.ts', 'evidence-record.service.ts', 'workstation.controller.ts']));
  });

  it('never imports the broker, the order simulator or paper execution', () => {
    const offenders = sources.flatMap((s) =>
      imports(s.text)
        .filter((m) => /(^|\/)(broker|sim|paper-execution|trader-ceo|autonomous)(\/|$)/.test(m) && !/sim\/ist-time\.util$/.test(m))
        .map((m) => `${s.file} -> ${m}`),
    );
    expect(offenders).toEqual([]);
  });

  it('calls out only to the live-feed bridge (env-configured host, never user input)', () => {
    const fetches = sources.flatMap((s) => [...s.text.matchAll(/fetch\(([^,)]+)/g)].map((m) => `${s.file}: ${m[1].trim()}`));
    // The fetch argument is either the bridge helper's result or `url`, the
    // local built from bridgeBase() (pinned to one file just below).
    for (const f of fetches) expect(f).toMatch(/: (?:url|.*\b(?:bridgeUrl|bridgeBase)\(.*)$/);
    const urlBuilders = sources.filter((s) => /const url = `\$\{this\.market\.bridgeBase\(\)\}/.test(s.text)).map((s) => s.file);
    expect(urlBuilders).toEqual(['structure-scan.service.ts']);
  });

  it('exposes no route that writes anything but the caller\'s own pins', () => {
    const controller = sources.find((s) => s.file === 'workstation.controller.ts')!.text;
    const writes = [...controller.matchAll(/@(Post|Put|Patch|Delete)\('([^']*)'\)/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(writes).toEqual(['Put pins/:symbol', 'Delete pins/:symbol']);
    const code = controller.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/order|broker|execute/i);
  });

  it('M5 phase 3: every customer data route is behind the access guard; the only other writes are the admin grant and revoke', () => {
    const controller = sources.find((s) => s.file === 'workstation.controller.ts')!.text;
    expect(controller).toMatch(/@UseGuards\(AuthGuard, IntelligenceAccessGuard\)\s*@Controller\('workstation'\)\s*export class WorkstationController/);
    const admin = sources.find((s) => s.file === 'admin-intelligence-access.controller.ts')!.text;
    expect(admin).toMatch(/@UseGuards\(AdminAccessGuard\)\s*@Right\('access'\)\s*@Controller\('admin\/intelligence-access'\)/);
    const writes = [...admin.matchAll(/@(Post|Put|Patch|Delete)\('([^']*)'\)/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(writes).toEqual(['Post grant', 'Post revoke']);
    // No other file in this folder declares a write route.
    const others = sources.filter((s) => !['workstation.controller.ts', 'admin-intelligence-access.controller.ts'].includes(s.file) && /@(Post|Put|Patch|Delete)\(/.test(s.text));
    expect(others.map((s) => s.file)).toEqual([]);
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * The product is StartOva Intelligence. Its earlier name survives inside the
 * code (service and access names, which no customer sees), but never in a text a
 * customer reads. This reads every string of the website and of the API parts
 * that answer customers.
 */
const REPO = join(__dirname, '../../../..');
const ROOTS = [
  'apps/web/src',
  'packages/types/src',
  ...['ai', 'billing', 'discipline', 'entitlements', 'learning', 'mail', 'notification', 'paper-autopilot', 'research', 'sim', 'workstation'].map((d) => `services/api/src/${d}`),
];
/** Screens of the retired workspace. No page shows them (archive step M10). */
const NOT_SHOWN = /apps[\\/]web[\\/]src[\\/]components[\\/]sentinel[\\/]|apps[\\/]web[\\/]src[\\/]lib[\\/]sentinel[\\/]/;
/** Test scenarios, tool names for the model and service logs, not customer text. */
const INTERNAL = /services[\\/]api[\\/]src[\\/]ai[\\/]eval[\\/]/;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return files(path);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec|d)\./.test(e.name) ? [path] : [];
  });
}

function textsWithOldName(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    // What a service writes to its own log is not a customer text.
    if (ts.isCallExpression(node) && /\blog(ger)?\.\w+$/.test(node.expression.getText())) return;
    if (ts.isImportDeclaration(node)) return;
    // How an old product is found in Stripe. Never shown.
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'createdInStripeAs') return;
    const text = ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : '';
    if (/\bSentinel\b|\bSENTINEL\b(?!_)/.test(text)) {
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      found.push(`${relative(REPO, file).replaceAll('\\', '/')}:${line} ${text.trim().slice(0, 110)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('the product name in customer texts', () => {
  it('is StartOva Intelligence everywhere', () => {
    const all = ROOTS.flatMap((root) => files(join(REPO, root)))
      .filter((f) => !NOT_SHOWN.test(f) && !INTERNAL.test(f))
      .flatMap(textsWithOldName);
    expect(all).toEqual([]);
  });
});

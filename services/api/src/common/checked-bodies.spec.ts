import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';
import * as validators from 'class-validator';
import { describe, expect, it } from 'vitest';

/**
 * Every route that reads a body checks it, read from the code itself: a new route is in this test without anybody
 * adding it. A body is checked when its type is a class with a rule on every field, or when `@Body()` is given a pipe.
 * Anything else (an inline type, an interface, `unknown`) is `Object` at run time, and the global ValidationPipe lets
 * it pass unread.
 */
const SRC = join(__dirname, '..');
const RULES = new Set(Object.keys(validators).filter((k) => k !== 'IsOptional'));
const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && !/\.(spec|test|d)\.ts$/.test(f)).map((f) => ({ name: f.replace(/\\/g, '/'), node: ts.createSourceFile(f, readFileSync(join(SRC, f), 'utf8'), ts.ScriptTarget.Latest, true) }));

const decorators = (node: ts.Node) => (ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : []).map((d) => ({ name: ts.isCallExpression(d.expression) ? d.expression.expression.getText() : d.expression.getText(), args: ts.isCallExpression(d.expression) ? d.expression.arguments : undefined }));
const classes = new Map<string, ts.ClassDeclaration[]>();
for (const f of files) f.node.forEachChild((n) => { if (ts.isClassDeclaration(n) && n.name) classes.set(n.name.text, [...(classes.get(n.name.text) ?? []), n]); });

// Our own rules made of theirs, like `Bound(0, 100)`.
for (const f of files) f.node.forEachChild((n) => { if (ts.isVariableStatement(n)) for (const d of n.declarationList.declarations) if (d.initializer && /PropertyDecorator/.test(d.getText()) && [...RULES].some((r) => new RegExp(`\\b${r}\\(`).test(d.initializer!.getText()))) RULES.add(d.name.getText()); });

/** Why a class does not check everything; null when it does. */
function gap(name: string): string | null {
  const found = classes.get(name);
  if (!found) return `${name} is not a class`;
  for (const c of found) {
    const parent = c.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression.getText();
    const inherited = parent && /^\w+$/.test(parent) ? gap(parent) : null;
    if (inherited) return inherited;
    for (const m of c.members) if (ts.isPropertyDeclaration(m) && !decorators(m).some((d) => RULES.has(d.name))) return `${name}.${m.name.getText()} has no rule`;
  }
  return null;
}

const bodies: Array<{ route: string; gap: string | null }> = [];
for (const f of files.filter((x) => x.node.text.includes('@Controller('))) {
  const visit = (n: ts.Node): void => {
    if (ts.isMethodDeclaration(n)) for (const p of n.parameters) {
      const body = decorators(p).find((d) => d.name === 'Body');
      if (!body) continue;
      const piped = body.args?.some((a) => !ts.isStringLiteralLike(a));
      const type = p.type?.getText() ?? 'no type';
      bodies.push({ route: `${f.name} ${n.name.getText()}`, gap: piped ? null : /^\w+$/.test(type) ? gap(type) : `inline type ${type.replace(/\s+/g, ' ').slice(0, 60)}` });
    }
    n.forEachChild(visit);
  };
  visit(f.node);
}

describe('what a route reads', () => {
  it('finds the routes with a body', () => { expect(bodies.length).toBeGreaterThan(80); });
  it('checks every body', () => { expect(bodies.filter((b) => b.gap).map((b) => `${b.route}: ${b.gap}`)).toEqual([]); });
});

import { cleanup } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, expect } from 'vitest';

afterEach(cleanup);

if (typeof document !== 'undefined') {
  // jsdom has no modal windows. Only opening and closing is stood in for here; that
  // the focus stays inside is the browser's own work and is checked in a browser.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  // Nor has it drawing; axe only asks whether it can measure an icon font.
  HTMLCanvasElement.prototype.getContext = () => null;
}

/** No accessibility fault. Colours need a real browser and are checked in tokens.test.ts. */
export async function expectAccessible(node: Element = document.body) {
  const { violations } = await axe.run(node, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } });
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`)).toEqual([]);
}

import type { DrawingRecord } from './records';

/**
 * Where the records of this visit stand. On its own, and without a program behind it: every
 * page loads this file, because every page has to forget them when somebody signs out. What
 * works with the records is loaded with the chart.
 */
export const recordStore: { all: DrawingRecord[] } = { all: [] };
export const forgetRecords = () => { recordStore.all = []; };

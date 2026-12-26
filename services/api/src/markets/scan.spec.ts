import 'reflect-metadata';
import { ValidationPipe, type Type } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { sectorMapEnabled } from '../workstation/sector-map.service';
import { ItemsDto, NameDto, SaveScanDto, ScanDto } from './markets.dto';
import { asRowNames, runScan, scanRows } from './scan';
import { oldWatchlist } from './watchlists.service';

const quote = (symbol: string, over = {}) => ({ instrumentId: symbol, symbol, displayName: symbol, ltp: 110, changePct: 10, previousClose: 100, open: 102, high: 112, low: 100, volume: 1_000_000, ...over });

describe('scan', () => {
  const rows = scanRows(
    [quote('A'), quote('A2', { instrumentId: 'A' }), quote('DARK', { ltp: null }), quote('NEW', { ltp: 50, changePct: null, previousClose: null, open: null, high: null, low: null, volume: null }), null, 'x'],
    new Map([['A', 'Metals']]),
  );

  it('works the figures out from the quote, counts an instrument once and leaves out what has no price', () => {
    expect(rows.map((r) => r.symbol)).toEqual(['A', 'NEW']);
    expect(rows[0]).toMatchObject({ sector: 'Metals', price: 110, changePct: 10, valueCr: 11 });
    expect(rows[0].gapPct).toBeCloseTo(2);
    expect(rows[0].rangePct).toBeCloseTo(83.33, 1);
    expect(rows[1]).toMatchObject({ changePct: null, valueCr: null, gapPct: null, rangePct: null });
  });

  it('finds a stock of a list under its other name', () => {
    const stocks = [quote('ETERNAL', { instrumentId: '1' }), quote('ZOMATO', { instrumentId: '1' }), quote('TCS')];
    expect(runScan(scanRows(stocks, new Map()), { listId: 'x' }, asRowNames(stocks, ['ZOMATO', 'GONE'])).map((r) => r.symbol)).toEqual(['ETERNAL']);
  });

  it('searches the stored history: averages, RSI, 52 weeks, usual volume; a new high of today counts', () => {
    const f = { day: '2026-12-24', before: { w1: null, m1: null, m3: null, y1: null }, high52: 111, low52: 55, sma50: 100, sma200: 120, rsi14: 64, volume20: 400_000, line: [] };
    const [row] = scanRows([quote('A')], new Map(), new Map([['A', f]]));
    expect(row).toMatchObject({ vs50Pct: 10, rsi: 64, volumeTimes: 2.5, aboveLowPct: 100 });
    expect(row.vs200Pct).toBeCloseTo(-8.33, 1);
    // Today's high of 112 is above the stored 111.
    expect(row.belowHighPct).toBeCloseTo(1.79, 1);
    const found = (c: Parameters<typeof runScan>[1]) => runScan([row, ...rows], c).length;
    expect([found({ average50: 'above' }), found({ average50: 'below' }), found({ average200: 'below' }), found({ rsiMin: 60, rsiMax: 70 }), found({ fromHighMax: 2 }), found({ fromHighMax: 1 }), found({ volumeTimesMin: 2 })]).toEqual([1, 0, 1, 1, 1, 0, 1]);
  });

  it('never matches an unknown figure, not even against zero or less', () => {
    const found = (c: Parameters<typeof runScan>[1]) => runScan(rows, c).map((r) => r.symbol);
    expect(found({})).toEqual(['A', 'NEW']);
    expect(found({ changeMax: 100 })).toEqual(['A']);
    expect(found({ valueMin: 0 })).toEqual(['A']);
    expect(found({ priceMax: 60 })).toEqual(['NEW']);
    expect(found({ sector: 'Metals', rangeMin: 80 })).toEqual(['A']);
    expect(found({ sector: 'Banks' })).toEqual([]);
  });
});

describe('what the routes accept', () => {
  // The same pipe as main.ts.
  const pipe = new ValidationPipe({ whitelist: true, transform: true });
  const read = (metatype: Type, value: unknown) => pipe.transform(value, { type: 'body', metatype });
  const refuse = (metatype: Type, value: unknown) => expect(read(metatype, value)).rejects.toMatchObject({ status: 400 });

  it('a scan: only listed conditions, only numbers within bounds', async () => {
    expect(await read(ScanDto, { changeMin: 1, sql: 'drop' })).toEqual({ changeMin: 1 });
    await refuse(ScanDto, { changeMin: '1; drop' });
    await refuse(ScanDto, { rangeMax: 101 });
    await refuse(ScanDto, { listId: 'mine' });
    await refuse(SaveScanDto, { name: 'x', conditions: { priceMin: -1 } });
    await refuse(SaveScanDto, { name: 'x' });
  });

  it('a list: a real name, real symbols, a bounded number', async () => {
    expect(await read(NameDto, { name: '  My   metals ' })).toEqual({ name: 'My metals' });
    for (const name of ['', '   ', 'a'.repeat(41), '<script>', 'a\u202eb', 5]) await refuse(NameDto, { name });
    expect(await read(ItemsDto, { items: [{ symbol: ' m&m ' }] })).toEqual({ items: [{ symbol: 'M&M' }] });
    for (const items of [[], [{ symbol: '<b>' }], [{ symbol: 'A', contract: '"' }], Array(101).fill({ symbol: 'A' }), 'A']) await refuse(ItemsDto, { items });
  });
});

it('the old list is read defensively', () => {
  for (const value of [null, 5, {}, { watchlist: 'x' }]) expect(oldWatchlist(value)).toEqual([]);
});

it('the sector map has its own switch', () => {
  expect(sectorMapEnabled({})).toBe(false);
  expect(sectorMapEnabled({ WORKSTATION_STRUCTURE_SCAN: 'on' })).toBe(true);
  expect(sectorMapEnabled({ SECTOR_MAP: 'on' })).toBe(true);
  expect(sectorMapEnabled({ SECTOR_MAP: 'off', WORKSTATION_STRUCTURE_SCAN: 'on' })).toBe(false);
});

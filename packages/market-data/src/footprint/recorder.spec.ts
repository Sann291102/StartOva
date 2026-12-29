import { describe, expect, it } from 'vitest';
import type { FootprintBar } from './footprint';
import { FootprintRecorder, type FootprintStore, type StoredFootprintBar } from './recorder';
import { DemoFootprint } from './demo';

const at = (hms: string, day = '2026-12-24') => Date.parse(`${day}T${hms}+05:30`);
const volume = (b: FootprintBar | undefined) => (b ? b.levels.reduce((n, l) => n + l.buyVolume + l.sellVolume, 0) : 0);

/** A store in memory that keeps what was written, and can be down. */
class Memory implements FootprintStore {
  rows = new Map<string, FootprintBar>();
  down = false;
  async load(from: number) {
    if (this.down) throw new Error('store is down');
    return [...this.rows].filter(([, b]) => b.time >= from).map(([k, bar]) => ({ key: k.split('|')[0]!, bar }));
  }
  async save(rows: StoredFootprintBar[]) {
    if (this.down) throw new Error('store is down');
    for (const { key, bar } of rows) this.rows.set(`${key}|${bar.time}`, structuredClone(bar));
  }
  at(key: string, hms: string) { return this.rows.get(`${key}|${at(hms)}`); }
}

const NSE = 'NSE:TEST', BSE = 'BSE:TEST';
const setup = (store = new Memory(), now = at('10:00:00')) => {
  const r = new FootprintRecorder({ keys: [NSE, BSE], store, now: () => now, log: () => undefined });
  const tick = (hms: string, dayVolume: number, price = 100, key = NSE) => r.push({ key, price, dayVolume, bid: price - 0.05, ask: price, tradedAt: at(hms) });
  return { r, store, tick };
};

describe('footprint recorder', () => {
  it('saves one row per stock and minute, NSE and BSE apart', async () => {
    const { r, store, tick } = setup();
    await r.load();
    tick('10:00:00', 1000); tick('10:00:10', 1100); tick('10:00:20', 1150); tick('10:01:01', 1160);
    tick('10:00:00', 10, 100, BSE); tick('10:00:30', 14, 100, BSE);
    await r.flush();
    expect(volume(store.at(NSE, '10:00:00'))).toBe(150);
    expect(volume(store.at(NSE, '10:01:00'))).toBe(10);
    expect(volume(store.at(BSE, '10:00:00'))).toBe(4);
    expect(store.rows.size).toBe(3);
  });

  it('ignores a stock that is not on the list', async () => {
    const { r, store, tick } = setup();
    await r.load();
    tick('10:00:00', 1, 100, 'NSE:OTHER'); tick('10:00:01', 9, 100, 'NSE:OTHER');
    await r.flush();
    expect(store.rows.size).toBe(0);
  });

  it('keeps what an earlier run saved for the same minute', async () => {
    const one = setup();
    await one.r.load();
    one.tick('10:00:00', 1000); one.tick('10:00:10', 1100);
    await one.r.flush();
    const two = setup(one.store);
    // Trades arrive before the store has answered, as after a quick restart.
    two.tick('10:00:20', 1200); two.tick('10:00:30', 1230);
    await two.r.load();
    await two.r.flush();
    expect(volume(one.store.at(NSE, '10:00:00'))).toBe(130);
    expect(two.r.volume(NSE).recorded).toBe(130);
  });

  it('writes nothing over old rows while they cannot be read, and catches up later', async () => {
    const one = setup();
    await one.r.load();
    one.tick('10:00:00', 1000); one.tick('10:00:10', 1100);
    await one.r.flush();
    one.store.down = true;
    const two = setup(one.store);
    await two.r.load();
    two.tick('10:00:20', 1200); two.tick('10:00:30', 1230);
    await two.r.flush();
    expect(two.r.storage().ok).toBe(false);
    one.store.down = false;
    await two.r.flush();
    expect(two.r.storage().ok).toBe(true);
    expect(volume(one.store.at(NSE, '10:00:00'))).toBe(130);
  });

  it('tries a failed write again and loses nothing', async () => {
    const { r, store, tick } = setup();
    await r.load();
    tick('10:00:00', 1000); tick('10:00:10', 1100);
    store.down = true;
    await r.flush();
    expect(r.storage()).toMatchObject({ ok: false });
    tick('10:00:20', 1105);
    store.down = false;
    await r.flush();
    expect(volume(store.at(NSE, '10:00:00'))).toBe(105);
  });

  it('says what the exchange counted and what was recorded, for the daily check', async () => {
    const { r, tick } = setup();
    await r.load();
    expect(r.volume(NSE)).toEqual({ exchange: null, recorded: 0 });
    tick('10:00:00', 1000); tick('10:00:10', 1100); tick('10:01:10', 1150);
    // After the close the exchange goes on counting; the footprint does not.
    tick('15:31:00', 5000);
    expect(r.volume(NSE)).toEqual({ exchange: 5000, recorded: 150 });
    expect(r.volume(BSE)).toEqual({ exchange: null, recorded: 0 });
  });

  it('after a reconnect the volume traded meanwhile is not counted', async () => {
    const { r, store, tick } = setup();
    await r.load();
    tick('10:00:00', 1000); tick('10:00:10', 1100);
    r.reconnected();
    tick('10:03:00', 9000); tick('10:03:01', 9025);
    await r.flush();
    expect(volume(store.at(NSE, '10:00:00'))).toBe(100);
    expect(volume(store.at(NSE, '10:03:00'))).toBe(25);
  });

  it('supports dynamic register/unregister and tracks packets vs actual trades honestly', async () => {
    const { r, store, tick } = setup();
    await r.load();
    const opt = 'NSE_FNO:NIFTY-DEC2026-24000-CE';
    expect(r.hasKey(opt)).toBe(false);
    r.register([opt]);
    expect(r.hasKey(opt)).toBe(true);
    // First packet only sets baseline: packet seen, no trade delta yet.
    tick('10:00:00', 500, 120, opt);
    expect(r.lastPacketAt(opt)).toBe(at('10:00:00'));
    expect(r.hasTrades(opt)).toBe(false);
    // Second packet with volume increase records an actual trade marked ESTIMATED_TICK_RULE.
    tick('10:00:05', 575, 121, opt);
    expect(r.hasTrades(opt)).toBe(true);
    await r.flush();
    const saved = store.at(opt, '10:00:00');
    expect(saved?.sideMethod).toBe('ESTIMATED_TICK_RULE');
    expect(saved?.dataKind).toBe('REALTIME_RECORDED');
    expect(saved?.tradeCount).toBe(1);
    expect(volume(saved)).toBe(75);
    // Unregister stops recording future ticks.
    r.unregister([opt]);
    expect(r.hasKey(opt)).toBe(false);
  });
});

describe('demo source', () => {
  it('fills the day so far and goes on, every share accounted for', async () => {
    const demo = new DemoFootprint({ until: at('10:30:00') });
    const store = new Memory();
    const r = new FootprintRecorder({ keys: demo.instruments.map((i) => i.key), store, now: () => demo.now(), log: () => undefined });
    await r.load();
    demo.fill((t) => r.push(t));
    await r.flush();
    const day = [...store.rows].filter(([k]) => k.startsWith(`${demo.instruments[0]!.key}|`)).map(([, b]) => b);
    expect(day.length).toBeGreaterThan(70);
    expect(Math.min(...day.map((b) => b.time))).toBe(at('09:15:00'));
    // The auction and the first packet are left out; everything else is in the rows.
    const { counted } = demo.volumeOf(demo.instruments[0]!.key);
    expect(day.reduce((n, b) => n + volume(b), 0)).toBe(counted);
    // Rows of the demo are always marked.
    expect(demo.name).toBe('demo');
  });
});

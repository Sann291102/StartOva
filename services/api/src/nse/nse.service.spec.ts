import { describe, expect, it } from 'vitest';
import { NseController } from './nse.controller';
import { NseService, eventDay, parseParticipantOi } from './nse.service';

/**
 * The participant-OI report is the derivatives half of "what are institutions
 * doing", and it arrives as a CSV whose headers carry trailing whitespace and
 * whose first line is a title rather than data. Every failure mode here is a
 * confident number attributed to the wrong participant or the wrong column.
 *
 * The fixture is the real file, byte-for-byte as returned by
 * archives.nseindia.com on 2026-08-16 for the 14-Aug-2026 session — including
 * the doubled quotes on the title line and the padded headers.
 */

const REAL_CSV = [
  '""Participant wise Open Interest (no. of contracts) in Equity Derivatives as on Aug 14, 2026"",,,,,,,,,,,,,,',
  'Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short       ,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short,Option Stock Call Long,Option Stock Put Long,Option Stock Call Short,Option Stock Put Short,Total Long Contracts      ,Total Short Contracts',
  'Client,211638,55956,3275125,261974,3205535,2649873,3072956,3257565,2832221,977719,1540281,1301705,13152111,9490438',
  'DII,50830,20040,329392,4402412,7380,50603,130,0,928,40785,352194,19703,479918,4794479',
  'FII,25537,202235,3535257,2910988,537355,975053,814000,477877,216502,378403,415544,211113,5668106,5031758',
  '',
].join('\n');

describe('parseParticipantOi', () => {
  it('reads the session out of the title line', () => {
    // The date is not in any column — losing it would leave the numbers
    // undated, which for an end-of-day report is the whole context.
    expect(parseParticipantOi(REAL_CSV).session).toBe('Aug 14, 2026');
  });

  it('reads every participant row', () => {
    expect(parseParticipantOi(REAL_CSV).rows.map((r) => r.participant)).toEqual(['Client', 'DII', 'FII']);
  });

  it('matches columns by name despite the padding in the real header', () => {
    // "Future Stock Short       " and "Total Long Contracts      " ship with
    // trailing spaces. An untrimmed name-based lookup misses silently and
    // returns null for a column that is right there.
    const fii = parseParticipantOi(REAL_CSV).rows.find((r) => r.participant === 'FII')!;
    expect(fii.totalLong).toBe(5668106);
    expect(fii.totalShort).toBe(5031758);
  });

  it('preserves the index-futures skew that makes this report worth reading', () => {
    const fii = parseParticipantOi(REAL_CSV).rows.find((r) => r.participant === 'FII')!;
    expect(fii.futureIndexLong).toBe(25537);
    expect(fii.futureIndexShort).toBe(202235);
    // ~8x more short than long — the positioning fact a cash-flow number
    // cannot express.
    expect(fii.futureIndexShort! / fii.futureIndexLong!).toBeGreaterThan(7);
  });

  it('does not confuse one participant s row with another s', () => {
    const rows = parseParticipantOi(REAL_CSV).rows;
    expect(rows.find((r) => r.participant === 'DII')!.futureIndexLong).toBe(50830);
    expect(rows.find((r) => r.participant === 'Client')!.futureIndexLong).toBe(211638);
  });

  it('returns nothing rather than guessing when the file is truncated', () => {
    expect(parseParticipantOi('').rows).toEqual([]);
    expect(parseParticipantOi('just a title line').rows).toEqual([]);
  });

  it('survives a missing column instead of shifting every value left', () => {
    // If NSE drops or renames a column, the named lookup yields null for that
    // field and every other field stays correct. An index-based reader would
    // silently report the neighbouring column's number.
    const csv = [
      '""Participant wise Open Interest as on Aug 14, 2026"",,',
      'Client Type,Future Index Long,Total Long Contracts',
      'FII,25537,5668106',
    ].join('\n');
    const fii = parseParticipantOi(csv).rows[0];
    expect(fii.futureIndexLong).toBe(25537);
    expect(fii.totalLong).toBe(5668106);
    expect(fii.futureIndexShort).toBeNull();
  });

  it('reads CRLF line endings', () => {
    expect(parseParticipantOi(REAL_CSV.replace(/\n/g, '\r\n')).rows).toHaveLength(3);
  });

  it('reports an unparseable cell as null, never as zero', () => {
    // Zero is a position. "No value published" is not, and coercing one into
    // the other reports an institution as flat when it is unknown.
    const csv = [
      '""x as on Aug 14, 2026"",,',
      'Client Type,Future Index Long,Total Long Contracts',
      'FII,-,5668106',
    ].join('\n');
    expect(parseParticipantOi(csv).rows[0].futureIndexLong).toBeNull();
  });
});

describe('breadth under a delayed price display (Task 9B)', () => {
  const live = {
    index: 'NIFTY 50',
    last: 25465.2,
    percentChange: -0.38,
    advances: 18,
    declines: 32,
    unchanged: 0,
    fetchedAt: '2026-12-23T05:00:00.000Z',
  };

  async function breadthWith(delay: string | undefined) {
    const { NseService } = await import('./nse.service');
    if (delay === undefined) delete process.env.MARKET_DATA_DISPLAY_DELAY_MIN;
    else process.env.MARKET_DATA_DISPLAY_DELAY_MIN = delay;
    try {
      const svc = new NseService();
      (svc as unknown as { breadthLive: () => Promise<typeof live> }).breadthLive = async () => live;
      return await svc.breadth();
    } finally {
      delete process.env.MARKET_DATA_DISPLAY_DELAY_MIN;
    }
  }

  it('passes the index level through when prices are live', async () => {
    expect(await breadthWith(undefined)).toEqual(live);
  });

  it('withholds the near-live index level and change when delayed, keeping the counts', async () => {
    expect(await breadthWith('15')).toEqual({ ...live, last: null, percentChange: null });
  });
});

describe('the calendar of the exchange', () => {
  const row = (symbol: string, date: string) => ({ symbol, company: symbol, purpose: 'Financial Results', date, bm_desc: 'written by the company' });
  const answering = (rows: unknown) => {
    const svc = new NseService();
    (svc as unknown as { readJson: () => Promise<unknown> }).readJson = async () => rows;
    return svc;
  };
  const rows = [row('A', '23-Dec-2026'), row('B', '24-Dec-2026'), row('C', '4-Jan-2027'), row('D', 'soon')];

  it('reads the day as the exchange writes it, and nothing else', () => {
    expect(['24-Dec-2026', '4-JAN-2027', '24-Xyz-2026', '2026-12-24', null].map(eventDay)).toEqual(['2026-12-24', '2027-01-04', null, null, null]);
  });

  it('a small question first does not shorten the next answer', async () => {
    const svc = answering(rows);
    expect((await svc.eventCalendar(1)).events).toHaveLength(1);
    expect((await svc.eventCalendar(100)).events).toHaveLength(4);
  });

  it('a silent exchange is asked once a minute, and the holidays stay', async () => {
    let asked = 0;
    const svc = new NseService();
    (svc as unknown as { readJson: () => Promise<unknown> }).readJson = async () => { asked += 1; throw new Error('refused by host'); };
    await expect(svc.fiiDiiFlow()).rejects.toMatchObject({ status: 503, message: 'The website of NSE does not answer right now.' });
    await expect(svc.fiiDiiFlow()).rejects.toMatchObject({ status: 503 });
    expect(asked).toBe(1);
    expect(await new NseController(svc).events(undefined, '2026-12-25', '2026-12-25')).toEqual({ events: null, fetchedAt: null, holidays: ['2026-12-25'] });
  });

  it('answers a range with its holidays, and refuses a bad or a long one', async () => {
    const controller = new NseController(answering(rows));
    expect(await controller.events(undefined, '2026-12-24', '2027-01-04')).toMatchObject({ events: [{ symbol: 'B' }, { symbol: 'C' }], holidays: ['2026-12-25'] });
    for (const [from, to] of [['2026-12-24', undefined], ['x', '2026-12-24'], ['2026-12-24', '2026-12-23'], ['2026-01-01', '2026-12-31']] as const) await expect(controller.events(undefined, from, to)).rejects.toMatchObject({ status: 400 });
  });
});

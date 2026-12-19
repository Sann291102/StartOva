import { describe, expect, it } from 'vitest';
import { autonomousIndianSpecs, contextOnlySpecs } from '../universe/market-spec';
import { indianMarketState, preOpenSubPhaseAt, specialSessionFor } from './indian-session';

/** Helper: construct exact IST clock as UTC Date (IST = UTC+05:30). */
function ist(dateKey: string, hh: number, mm: number, ss = 0): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh - 5, mm - 30, ss));
}

describe('indianMarketState — session lifecycle (Asia/Kolkata)', () => {
  const tradingDay = '2026-12-15'; // Tuesday (verified NSE trading day)
  const holidayDay = '2026-12-25'; // Friday (Christmas NSE holiday)
  const saturday = '2026-12-12'; // Saturday weekend

  it('transitions deterministically across the full trading day schedule', () => {
    // 1. Before 08:30 IST -> DORMANT_MARKET_CLOSED
    const early = indianMarketState(ist(tradingDay, 7, 30));
    expect(early.state).toBe('DORMANT_MARKET_CLOSED');
    expect(early.isDormant).toBe(true);
    expect(early.isContinuousScanAllowed).toBe(false);
    expect(early.nextPhase).toBe('PREPARING');

    // 2. 08:30–08:59 IST -> PREPARING (warm-up)
    const warmup = indianMarketState(ist(tradingDay, 8, 35));
    expect(warmup.state).toBe('PREPARING');
    expect(warmup.isContinuousScanAllowed).toBe(false);
    expect(warmup.nextPhase).toBe('PRE_OPEN');

    // 3 & 4. 09:00–09:14 IST -> PRE_OPEN with all 4 exchange sub-phases
    const p1 = indianMarketState(ist(tradingDay, 9, 2));
    expect(p1.state).toBe('PRE_OPEN');
    expect(p1.preOpenSubPhase).toBe('ORDER_ENTRY');
    expect(p1.isContinuousScanAllowed).toBe(false);

    expect(indianMarketState(ist(tradingDay, 9, 7)).preOpenSubPhase).toBe('ORDER_MODIFICATION');
    expect(indianMarketState(ist(tradingDay, 9, 11)).preOpenSubPhase).toBe('MATCHING');
    expect(indianMarketState(ist(tradingDay, 9, 13)).preOpenSubPhase).toBe('BUFFER_OPENING_MAP');

    // 5. 09:15 IST -> OPENING (continuous scan active), 09:30 -> ACTIVE_MARKET
    const open = indianMarketState(ist(tradingDay, 9, 15));
    expect(open.state).toBe('OPENING');
    expect(open.isContinuousScanAllowed).toBe(true);

    const mid = indianMarketState(ist(tradingDay, 11, 0));
    expect(mid.state).toBe('ACTIVE_MARKET');
    expect(mid.isContinuousScanAllowed).toBe(true);
    expect(mid.isSquareOffWindow).toBe(false);

    const sqOff = indianMarketState(ist(tradingDay, 15, 20));
    expect(sqOff.state).toBe('ACTIVE_MARKET');
    expect(sqOff.isSquareOffWindow).toBe(true);

    // 8 & 9. After 15:30 IST -> POST_MARKET until eodCompleted, then DORMANT_MARKET_CLOSED
    const post = indianMarketState(ist(tradingDay, 15, 35), { eodCompleted: false });
    expect(post.state).toBe('POST_MARKET');
    expect(post.isContinuousScanAllowed).toBe(false);

    const postDone = indianMarketState(ist(tradingDay, 15, 45), { eodCompleted: true });
    expect(postDone.state).toBe('DORMANT_MARKET_CLOSED');
    expect(postDone.isDormant).toBe(true);
  });

  it('stays MARKET_HOLIDAY all day on NSE trading holidays and DORMANT on weekends', () => {
    expect(indianMarketState(ist(holidayDay, 10, 30)).state).toBe('MARKET_HOLIDAY');
    expect(indianMarketState(ist(holidayDay, 10, 30)).isDormant).toBe(true);
    expect(indianMarketState(ist(holidayDay, 10, 30)).isContinuousScanAllowed).toBe(false);
    expect(indianMarketState(ist(saturday, 11, 0)).state).toBe('DORMANT_MARKET_CLOSED');
  });

  it('surfaces AUTHENTICATION_FAILED and DATA_DEGRADED during active/preparing windows', () => {
    const authFail = indianMarketState(ist(tradingDay, 8, 40), {
      authHealthy: false,
      authReason: 'Dhan token expired',
    });
    expect(authFail.state).toBe('AUTHENTICATION_FAILED');
    expect(authFail.isContinuousScanAllowed).toBe(false);

    const dataDeg = indianMarketState(ist(tradingDay, 10, 30), {
      authHealthy: true,
      dataDegraded: true,
      dataReason: 'Data API subscription inactive',
    });
    expect(dataDeg.state).toBe('DATA_DEGRADED');
    expect(dataDeg.isContinuousScanAllowed).toBe(false);
  });

  it('honors special exchange sessions (e.g. Muhurat session on a holiday/weekend)', () => {
    const env = {
      NSE_SPECIAL_SESSIONS_JSON: JSON.stringify([
        { dateKey: '2026-11-08', label: 'Muhurat 2026', warmupMinute: 1050, openMinute: 1095, closeMinute: 1155 },
      ]),
    } as NodeJS.ProcessEnv;

    const muhuratAt = ist('2026-11-08', 18, 30); // Sunday 18:30 IST during Muhurat trading
    expect(specialSessionFor(muhuratAt, env)?.label).toBe('Muhurat 2026');
    const state = indianMarketState(muhuratAt, { env });
    expect(state.state).toBe('ACTIVE_MARKET');
    expect(state.isContinuousScanAllowed).toBe(true);
    expect(preOpenSubPhaseAt(9 * 60 + 5)).toBe('ORDER_MODIFICATION');
  });

  it('restricts autonomous universe strictly to primary Indian indices and keeps BTCUSDT/GOLD context-only', () => {
    const indian = autonomousIndianSpecs().map((s) => s.symbol);
    expect(indian).toEqual(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX']);
    expect(indian).not.toContain('BTCUSDT');
    expect(indian).not.toContain('GOLD');

    const contextOnly = contextOnlySpecs().map((s) => s.symbol);
    expect(contextOnly).toContain('BTCUSDT');
    expect(contextOnly).toContain('GOLD');
  });
});

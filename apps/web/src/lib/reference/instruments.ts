/**
 * Instrument reference data: names and groupings only, never prices.
 *
 * Moved out of `lib/mock/market.ts` (audit P0, 2026-12-22). That file mixed
 * the real names search and the catalogue need with invented prices that
 * Home, the ticker and the dock used to show when the feed was unreachable.
 * Prices come only from the live feed; when it is unreachable a screen shows
 * the name and "—".
 */

export interface InstrumentRef {
  symbol: string;
  name: string;
}

export interface SectorRef {
  key: string;
  name: string;
}

export interface CommodityRef extends InstrumentRef {
  unit: string;
}

/** The five headline indices on Home and the ticker. */
export const HEADLINE_INDICES: InstrumentRef[] = [
  { symbol: 'NIFTY', name: 'NIFTY 50' },
  { symbol: 'BANKNIFTY', name: 'NIFTY Bank' },
  { symbol: 'SENSEX', name: 'BSE Sensex' },
  { symbol: 'FINNIFTY', name: 'Fin Nifty' },
  { symbol: 'INDIAVIX', name: 'India VIX' },
];

/** Extra indices the ticker carries after the headline five. */
export const TICKER_EXTRA_INDICES: InstrumentRef[] = [
  { symbol: 'MIDCPNIFTY', name: 'Midcap Select' },
  { symbol: 'NIFTYIT', name: 'NIFTY IT' },
  { symbol: 'NIFTYAUTO', name: 'NIFTY Auto' },
  { symbol: 'NIFTYPHARMA', name: 'NIFTY Pharma' },
];

/** The starter watchlist a new account sees. */
export const DEFAULT_WATCHLIST: InstrumentRef[] = [
  { symbol: 'NIFTY', name: 'NIFTY 50' },
  { symbol: 'BANKNIFTY', name: 'NIFTY Bank' },
  { symbol: 'RELIANCE', name: 'Reliance Ind.' },
  { symbol: 'INFY', name: 'Infosys' },
  { symbol: 'HDFCBANK', name: 'HDFC Bank' },
  { symbol: 'TATAMOTORS', name: 'Tata Motors' },
  { symbol: 'BAJFINANCE', name: 'Bajaj Finance' },
];

/** Large, frequently searched stocks (names only, used by search and the catalogue). */
export const NOTABLE_STOCKS: InstrumentRef[] = [
  { symbol: 'TATAMOTORS', name: 'Tata Motors' },
  { symbol: 'INFY', name: 'Infosys' },
  { symbol: 'RELIANCE', name: 'Reliance Ind.' },
  { symbol: 'HDFCBANK', name: 'HDFC Bank' },
  { symbol: 'SBIN', name: 'State Bank' },
  { symbol: 'BAJFINANCE', name: 'Bajaj Finance' },
  { symbol: 'ADANIENT', name: 'Adani Ent.' },
  { symbol: 'HINDUNILVR', name: 'HUL' },
  { symbol: 'ASIANPAINT', name: 'Asian Paints' },
  { symbol: 'TITAN', name: 'Titan Co.' },
];

/** Sector tiles: key and display name. */
export const SECTORS: SectorRef[] = [
  { key: 'it', name: 'IT' },
  { key: 'bank', name: 'Bank' },
  { key: 'auto', name: 'Auto' },
  { key: 'pharma', name: 'Pharma' },
  { key: 'fmcg', name: 'FMCG' },
  { key: 'metal', name: 'Metal' },
  { key: 'energy', name: 'Energy' },
  { key: 'realty', name: 'Realty' },
  { key: 'psu', name: 'PSU Bank' },
];

/** Representative constituents per sector, keyed by `SectorRef.key`. */
export const SECTOR_CONSTITUENTS: Record<string, InstrumentRef[]> = {
  it: [
    { symbol: 'TCS', name: 'Tata Consultancy Services' },
    { symbol: 'INFY', name: 'Infosys' },
    { symbol: 'HCLTECH', name: 'HCL Technologies' },
    { symbol: 'WIPRO', name: 'Wipro' },
    { symbol: 'TECHM', name: 'Tech Mahindra' },
  ],
  bank: [
    { symbol: 'HDFCBANK', name: 'HDFC Bank' },
    { symbol: 'ICICIBANK', name: 'ICICI Bank' },
    { symbol: 'KOTAKBANK', name: 'Kotak Mahindra Bank' },
    { symbol: 'AXISBANK', name: 'Axis Bank' },
    { symbol: 'SBIN', name: 'State Bank of India' },
  ],
  auto: [
    { symbol: 'MARUTI', name: 'Maruti Suzuki' },
    { symbol: 'TATAMOTORS', name: 'Tata Motors' },
    { symbol: 'M&M', name: 'Mahindra & Mahindra' },
    { symbol: 'BAJAJ-AUTO', name: 'Bajaj Auto' },
    { symbol: 'EICHERMOT', name: 'Eicher Motors' },
  ],
  pharma: [
    { symbol: 'SUNPHARMA', name: 'Sun Pharma' },
    { symbol: 'DRREDDY', name: "Dr Reddy's Labs" },
    { symbol: 'CIPLA', name: 'Cipla' },
    { symbol: 'DIVISLAB', name: "Divi's Laboratories" },
    { symbol: 'LUPIN', name: 'Lupin' },
  ],
  fmcg: [
    { symbol: 'HINDUNILVR', name: 'HUL' },
    { symbol: 'ITC', name: 'ITC' },
    { symbol: 'NESTLEIND', name: 'Nestle India' },
    { symbol: 'BRITANNIA', name: 'Britannia Industries' },
    { symbol: 'DABUR', name: 'Dabur India' },
  ],
  metal: [
    { symbol: 'TATASTEEL', name: 'Tata Steel' },
    { symbol: 'JSWSTEEL', name: 'JSW Steel' },
    { symbol: 'HINDALCO', name: 'Hindalco Industries' },
    { symbol: 'VEDL', name: 'Vedanta' },
    { symbol: 'SAIL', name: 'Steel Authority of India' },
  ],
  energy: [
    { symbol: 'RELIANCE', name: 'Reliance Industries' },
    { symbol: 'ONGC', name: 'Oil & Natural Gas Corp.' },
    { symbol: 'NTPC', name: 'NTPC' },
    { symbol: 'POWERGRID', name: 'Power Grid Corp.' },
    { symbol: 'ADANIGREEN', name: 'Adani Green Energy' },
  ],
  realty: [
    { symbol: 'DLF', name: 'DLF' },
    { symbol: 'GODREJPROP', name: 'Godrej Properties' },
    { symbol: 'OBEROIRLTY', name: 'Oberoi Realty' },
    { symbol: 'PRESTIGE', name: 'Prestige Estates' },
    { symbol: 'PHOENIXLTD', name: 'Phoenix Mills' },
  ],
  psu: [
    { symbol: 'SBIN', name: 'State Bank of India' },
    { symbol: 'BANKBARODA', name: 'Bank of Baroda' },
    { symbol: 'PNB', name: 'Punjab National Bank' },
    { symbol: 'CANBK', name: 'Canara Bank' },
    { symbol: 'UNIONBANK', name: 'Union Bank of India' },
  ],
};

/** MCX commodities shown on Markets: symbol, name and quote unit. */
export const COMMODITIES: CommodityRef[] = [
  { symbol: 'GOLD', name: 'Gold', unit: '10g' },
  { symbol: 'SILVER', name: 'Silver', unit: '1kg' },
  { symbol: 'CRUDEOIL', name: 'Crude Oil', unit: 'bbl' },
  { symbol: 'NATURALGAS', name: 'Natural Gas', unit: 'mmBtu' },
  { symbol: 'COPPER', name: 'Copper', unit: '1kg' },
];

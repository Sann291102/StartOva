/**
 * The short sector names of older links (`/markets?sector=bank`, also behind the
 * sector bars of Home), as parts of the full classification. They used to open
 * a list of five hand-picked stocks each; now they open every stock that
 * belongs there.
 */
interface Place { symbol: string; sector: string | undefined; industry: string | undefined }

/** Banks owned by the state: a fact of the bank that no field of the classification carries. All twelve, whether or not the feed has them. */
const STATE_BANKS = new Set(['BANKBARODA', 'BANKINDIA', 'MAHABANK', 'CANBK', 'CENTRALBK', 'INDIANB', 'IOB', 'PSB', 'PNB', 'SBIN', 'UCOBANK', 'UNIONBANK']);
const industry = (...names: string[]) => (p: Place) => p.industry !== undefined && names.includes(p.industry);
const sector = (...names: string[]) => (p: Place) => p.sector !== undefined && names.includes(p.sector);

export const SHORT_SECTORS: Readonly<Record<string, (p: Place) => boolean>> = {
  it: sector('Information Technology'),
  bank: industry('Banks'),
  auto: industry('Automobiles', 'Auto Components', 'Agricultural Commercial & Construction Vehicles'),
  pharma: industry('Pharmaceuticals & Biotechnology'),
  fmcg: sector('FMCG'),
  metal: sector('Metals & Mining'),
  energy: sector('Energy', 'Utilities'),
  realty: industry('Realty'),
  psu: (p) => p.industry === 'Banks' && STATE_BANKS.has(p.symbol),
};

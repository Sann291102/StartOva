/**
 * One pass of the Quant bots at a chosen moment, on the isolated stack, because a journey cannot wait for a Tuesday.
 * It uses the built server code and the TEST price feed, and refuses the shared development database.
 *
 *     DATABASE_URL=…:5435/… DHAN_LIVE_URL=http://127.0.0.1:4698 node quant-bots-pass.cjs <api-dist> 2027-01-05T15:06
 */
const [, , dist, moment] = process.argv;
if (!/:5435\//.test(process.env.DATABASE_URL ?? '') || !/127\.0\.0\.1|localhost/.test(process.env.DHAN_LIVE_URL ?? '')) throw new Error('only for an isolated stack');
const from = (path) => require(require('node:path').resolve(dist, path));
const { PrismaService } = from('prisma/prisma.service'), { MarketPriceService } = from('sim/market-price.service'), { OrderService } = from('sim/order.service'), { DisciplineService } = from('discipline/discipline.service');
const { HoldingsService } = from('sim/holdings.service'), { ExecutionControlService } = from('paper-execution/execution-control.service');
const { QuantBotsService } = from('quant-bots/quant-bots.service'), { QuantMarketService } = from('quant-bots/quant-market.service'), { QuantTradesService } = from('quant-bots/quant-trades.service');
(async () => {
  const prisma = new PrismaService(), prices = new MarketPriceService(prisma), limits = new DisciplineService(prisma), orders = new OrderService(prisma, prices, limits);
  const bots = new QuantBotsService(prisma, { register() {}, isLeader: () => true }, new QuantMarketService(prisma), new QuantTradesService(prisma, orders, prices, new HoldingsService(prisma, prices, { settleUser: async () => undefined })), prices, orders, new ExecutionControlService(prisma), limits);
  await bots.pass(new Date(`${moment}:00+05:30`));
  await prisma.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });

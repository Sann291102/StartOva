#!/usr/bin/env node
/**
 * CI guard: no live broker order path in the repository.
 *
 * StartOva never places a real order (product rule; owner decision 2026-12-22,
 * audit P0-1). Order execution is simulated in `services/api/src/sim` and the
 * paper engines. The only broker calls allowed are market data and session
 * management (charts, option chain, news, company info, profile, token renew).
 *
 * This scans every tracked file for the shapes a live order takes: broker
 * order endpoints, a broker order SDK, or an SDK order call. A match fails the
 * build with the file, line and rule. There is no allowlist in code on
 * purpose: if a match is a false positive, reword the code, not this guard.
 *
 *   node scripts/check-no-live-orders.mjs              scan the repository
 *   node scripts/check-no-live-orders.mjs --self-test  prove the rules match
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RULES = [
  {
    id: 'dhan-order-endpoint',
    why: 'Dhan order endpoint (super, forever, slicing or conditional orders)',
    re: /\/(?:super|forever|alerts)\/orders\b|\/orders\/slicing\b/,
  },
  {
    id: 'dhan-orders-call',
    why: 'a Dhan API base or client helper combined with /orders',
    re: /(?:api\.dhan\.co|DHAN_API\b|DHAN_BASE\b|DHAN_API_URL|dhan(?:Post|Get|Put|Delete|Request|Fetch)\b)[^\n]{0,80}?\/orders\b/,
  },
  {
    id: 'post-orders-request',
    why: 'a raw POST to a broker /orders path',
    re: /request\(\s*["']POST["']\s*,\s*["'`]\/(?:v2\/)?orders["'`]/i,
  },
  {
    id: 'dhanhq-sdk',
    why: 'the DhanHQ trading SDK (import or dependency pin)',
    re: /^\s*(?:import\s+dhanhq\b|from\s+dhanhq\b)|^\s*dhanhq\s*(?:[=<>~!]=|$)|["']dhanhq["']\s*:/m,
  },
  {
    id: 'broker-order-endpoint',
    why: 'another Indian broker order endpoint',
    re: /api\.kite\.trade\/orders|api(?:-hft|-v2)?\.upstox\.com\/v[23]\/order|angelbroking\.com\/rest\/secure\/angelbroking\/order|api(?:-t1)?\.fyers\.in\/api\/v[23]\/orders|groww\.in\/v1\/order/i,
  },
  {
    id: 'live-trading-permission',
    why: 'a permission or a route for trading real money, which must not even be named',
    re: /['"`]live[_-]?trade['"`]|['"`]execute[_-]?orders['"`]|trading\/live\b/i,
  },
  {
    id: 'sdk-order-call',
    why: 'a broker SDK order call',
    re: /\b(?:dhan|kite|smart_?api|upstox|fyers|broker)\w*\.(?:place_order|placeOrder|place_slice_order|place_super_order|modify_order|cancel_order)\s*\(/i,
  },
];

const SKIP_EXT = new Set([
  '.md', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.pdf', '.woff', '.woff2',
  '.ttf', '.otf', '.zip', '.gz', '.parquet', '.lock',
]);
const SKIP_PATHS = new Set(['package-lock.json', 'scripts/check-no-live-orders.mjs']);
const MAX_BYTES = 2 * 1024 * 1024;

/** Every rule hit in `text`, as { rule, why, line, snippet }. */
export function scanText(text) {
  const hits = [];
  for (const rule of RULES) {
    const re = new RegExp(rule.re.source, rule.re.flags.includes('g') ? rule.re.flags : `${rule.re.flags}g`);
    for (const m of text.matchAll(re)) {
      const line = text.slice(0, m.index).split('\n').length;
      hits.push({ rule: rule.id, why: rule.why, line, snippet: m[0].slice(0, 120) });
    }
  }
  return hits;
}

function trackedFiles(root) {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
  return out.toString('utf8').split('\0').filter(Boolean);
}

function scanRepo(root) {
  const findings = [];
  for (const rel of trackedFiles(root)) {
    if (SKIP_PATHS.has(rel) || SKIP_EXT.has(extname(rel).toLowerCase())) continue;
    // Read once and judge the bytes read (no separate stat, so no
    // check-then-use window).
    let buf;
    try {
      buf = readFileSync(resolve(root, rel));
    } catch {
      continue; // deleted in the working tree
    }
    if (buf.length > MAX_BYTES) continue;
    if (buf.includes(0)) continue; // binary
    for (const hit of scanText(buf.toString('utf8'))) findings.push({ file: rel, ...hit });
  }
  return findings;
}

function selfTest() {
  const mustMatch = [
    ['dhan-order-endpoint', 'return self.c.request("POST", "/super/orders", body=body)'],
    ['dhan-order-endpoint', "fetch(`${base}/orders/slicing`, { method: 'POST' })"],
    ['dhan-order-endpoint', 'POST /forever/orders'],
    ['dhan-orders-call', "await fetch(`${DHAN_API}/orders`, { method: 'POST', body })"],
    ['dhan-orders-call', "dhanPost('/orders', body)"],
    ['dhan-orders-call', "const url = 'https://api.dhan.co/v2/orders';"],
    ['post-orders-request', 'return self.c.request("POST", "/orders", body=body, category="order")'],
    ['dhanhq-sdk', 'from dhanhq import dhanhq'],
    ['dhanhq-sdk', 'import dhanhq'],
    ['dhanhq-sdk', 'dhanhq==2.3.0rc1'],
    ['dhanhq-sdk', '    "dhanhq": "^1.0.0",'],
    ['broker-order-endpoint', "requests.post('https://api.kite.trade/orders/regular')"],
    ['broker-order-endpoint', 'https://api-hft.upstox.com/v3/order/place'],
    ['live-trading-permission', "const ALLOWED = new Set(['paper_trade', 'live_trade']);"],
    ['live-trading-permission', "@Post('trading/live/authorize')"],
    ['sdk-order-call', 'kite.place_order(variety="regular")'],
    ['sdk-order-call', 'dhan.place_order(security_id="1333")'],
    ['sdk-order-call', 'smartApi.placeOrder(params)'],
  ];
  const mustNotMatch = [
    'const order = await placeOrderWithDiscipline(request);', // simulated OMS (web)
    "export function placeOrder(req: PlaceOrderRequest) { return api.post('/oms/orders', req); }",
    'await this.orders.placeOrder(userId, input);', // simulated engine (api)
    "const DHAN_API = 'https://api.dhan.co/v2';",
    'const res = await fetch(`${DHAN_API}/profile`);',
    "dhanPost('/charts/historical', body)",
    "dhanPost('/optionchain/expirylist', body)",
    "metadata: { link: '/orders' }",
    '# The DhanHQ v2 "Live Market Feed" documentation.',
    "router.push('/orders');",
    "environment: 'PAPER', liveExecutionAvailable: false",
  ];
  let failed = 0;
  for (const [rule, sample] of mustMatch) {
    if (!scanText(sample).some((h) => h.rule === rule)) {
      console.error(`self-test: rule ${rule} did not match: ${sample}`);
      failed++;
    }
  }
  for (const sample of mustNotMatch) {
    const hits = scanText(sample);
    if (hits.length) {
      console.error(`self-test: false positive (${hits.map((h) => h.rule).join(', ')}): ${sample}`);
      failed++;
    }
  }
  if (failed) {
    console.error(`check-no-live-orders self-test: ${failed} failure(s).`);
    process.exit(1);
  }
  console.log(
    `check-no-live-orders self-test: ${mustMatch.length} must-match and ${mustNotMatch.length} must-not-match samples OK.`,
  );
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--self-test')) {
    selfTest();
  } else {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const findings = scanRepo(root);
    if (findings.length) {
      console.error('Live broker order paths found. StartOva never places a real order (paper execution only):');
      for (const f of findings) console.error(`  ${f.file}:${f.line}  [${f.rule}] ${f.why}\n      ${f.snippet}`);
      process.exit(1);
    }
    console.log('check-no-live-orders: no live broker order path in tracked files.');
  }
}

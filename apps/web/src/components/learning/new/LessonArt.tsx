import type { ReactNode, SVGProps } from 'react';

/**
 * One drawing for each lesson, showing the thing the lesson teaches. Every
 * drawing is 220 by 84 and stands inside the <svg> of `Picture`. They are
 * drawings and not market data. Lessons about something seen on a chart show a
 * chart; options, indicators and drawdown show an object.
 *
 * Up and down use the candle colours a person may have chosen. The accent marks
 * what to look at, and `flat` is everything around it.
 */
const up = 'var(--candle-up)';
const down = 'var(--candle-down)';
const mark = 'var(--accent)';
const flat = 'var(--flat)';
const ink = 'var(--text)';
const quiet = 'var(--muted)';
const amber = 'var(--amber-fill)';
const panel = 'var(--card)';
const ground = 'var(--hover)';
const edge = 'var(--border2)';

const n = (v: number) => Math.round(v * 10) / 10;
const DASH = '4 4';

/** One candle. Prices are heights in the drawing, so a smaller number is a higher price. */
function Candle({ x, o, h, l, c, w = 9, color }: { x: number; o: number; h: number; l: number; c: number; w?: number; color?: string }) {
  const paint = color ?? (c <= o ? up : down);
  return (
    <>
      <path d={`M${n(x)} ${n(h)}V${n(l)}`} stroke={paint} strokeWidth={w > 16 ? 2.5 : 1.5} />
      <rect x={n(x - w / 2)} y={n(Math.min(o, c))} width={w} height={n(Math.max(2, Math.abs(o - c)))} rx={w > 16 ? 1.5 : 0} fill={paint} />
    </>
  );
}

/** Candles that follow a list of closes; the first number is the first open. */
function Candles({ x, step, closes, w = 8, color, wick = 3 }: { x: number; step: number; closes: readonly number[]; w?: number; color?: string; wick?: number }) {
  return closes.slice(1).map((c, i) => {
    const o = closes[i]!;
    return <Candle key={i} x={x + i * step} o={o} c={c} h={Math.min(o, c) - wick - (i % 3)} l={Math.max(o, c) + wick + ((i + 1) % 3)} w={w} color={color} />;
  });
}

function Line({ d, color, w = 2, ...rest }: { d: string; color: string; w?: number } & Omit<SVGProps<SVGPathElement>, 'd' | 'color'>) {
  return <path d={d} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" {...rest} />;
}

/** The part of the chart to look at: a band across it. */
function Band({ x = 8, y, w = 204, h, color = mark, opacity = 0.3 }: { x?: number; y: number; w?: number; h: number; color?: string; opacity?: number }) {
  return <rect x={x} y={y} width={w} height={h} fill={color} opacity={opacity} />;
}

function Dot({ x, y, r, color }: { x: number; y: number; r: number; color: string }) {
  return <circle cx={n(x)} cy={n(y)} r={r} fill={color} />;
}

function Ring({ x, y, r, color, w = 2 }: { x: number; y: number; r: number; color: string; w?: number }) {
  return <circle cx={n(x)} cy={n(y)} r={r} fill="none" stroke={color} strokeWidth={w} />;
}

function Label({ x, y, color = ink, size = 11, start, children }: { x: number; y: number; color?: string; size?: number; start?: boolean; children: ReactNode }) {
  return <text x={x} y={y} fill={color} fontSize={size} fontWeight={700} textAnchor={start ? 'start' : 'middle'}>{children}</text>;
}

const points = (p: ReadonlyArray<readonly [number, number]>) => `M${p.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}`;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The same four prices as an up candle and as a down candle: only open and close change places. */
function CandleAnatomy() {
  return (
    <>
      <path d="M52 25H168M52 59H168" stroke={quiet} strokeDasharray={DASH} />
      <path d="M82 10H102M118 10H138M82 74H102M118 74H138" stroke={mark} strokeDasharray={DASH} />
      <Candle x={82} o={59} h={10} l={74} c={25} w={24} />
      <Candle x={138} o={25} h={10} l={74} c={59} w={24} />
      <Label x={40} y={29}>C</Label><Label x={40} y={63}>O</Label>
      <Label x={180} y={29}>O</Label><Label x={180} y={63}>C</Label>
      <Label x={110} y={14} color={mark}>H</Label><Label x={110} y={78} color={mark}>L</Label>
    </>
  );
}

/** Doji, hammer, shooting star, bullish engulfing. */
function CandleShapes() {
  return (
    <>
      <Candle x={34} o={42} h={14} l={70} c={41} w={14} color={ink} />
      <Candle x={82} o={27} h={17} l={70} c={17} w={14} />
      <Candle x={128} o={57} h={14} l={67} c={67} w={14} />
      <Candle x={171} o={34} h={28} l={56} c={50} w={10} />
      <Candle x={190} o={60} h={16} l={70} c={22} w={20} />
    </>
  );
}

/** Two bands, each touched twice. */
function Zones() {
  return (
    <>
      <Band y={9} h={12} /><Band y={63} h={12} />
      <Candles x={19} step={10.7} closes={[42, 52, 64, 54, 42, 30, 20, 30, 40, 52, 64, 56, 44, 32, 20, 28, 40, 52, 62]} />
      {([[1, 68], [5, 16], [9, 68], [13, 16]] as const).map(([i, y]) => <Ring key={i} x={19 + i * 10.7} y={y} r={7.5} color={ink} w={1.6} />)}
    </>
  );
}

const SWINGS = [[12, 72], [44, 46], [66, 60], [104, 30], [126, 46], [166, 14], [186, 30], [206, 20]] as const;
/** The height of the swing line at x. */
function swingAt(x: number): number {
  const k = Math.max(1, SWINGS.findIndex(([at]) => at >= x));
  const [ax, ay] = SWINGS[k - 1]!;
  const [bx, by] = SWINGS[k]!;
  return ay + ((by - ay) * (x - ax)) / (bx - ax);
}
function Trend() {
  return (
    <>
      <Candles x={16} step={9.5} w={7} color={flat} closes={Array.from({ length: 21 }, (_, i) => swingAt(11 + i * 9.5))} />
      <Line d={points(SWINGS)} color={mark} w={2.6} />
      {[1, 3, 5].map((i) => { const [x, y] = SWINGS[i]!; return <g key={i}><Line d={`M${x - 13} ${y - 7}H${x + 13}`} color={up} /><Dot x={x} y={y} r={4.2} color={up} /></g>; })}
      {[2, 4, 6].map((i) => { const [x, y] = SWINGS[i]!; return <g key={i}><Line d={`M${x - 11} ${y + 8}H${x + 11}`} color={ink} w={1.6} /><Dot x={x} y={y} r={3.4} color={ink} /></g>; })}
    </>
  );
}

/** One part at risk below the entry, two parts above it: the boxes are 17 and 34 high. */
function RiskBox() {
  return (
    <>
      <Candles x={18} step={11} w={7} color={flat} closes={[60, 54, 58, 50, 54, 46, 50, 46]} />
      <Band x={100} y={12} w={84} h={34} color={up} opacity={0.32} /><Band x={100} y={46} w={84} h={17} color={down} opacity={0.45} />
      <Line d="M92 46H192" color={mark} w={2.6} /><Line d="M100 63H184" color={down} /><Line d="M100 12H184" color={up} />
      <Line d="M108 46L122 52L136 38L150 42L170 18" color={ink} />
      <Label x={191} y={33} start>2R</Label><Label x={191} y={59} start>1R</Label>
    </>
  );
}

function Ticket({ word, color, place }: { word: string; color: string; place: string }) {
  return (
    <g transform={place}>
      <path d="M0 4a4 4 0 0 1 4-4H104a4 4 0 0 1 4 4V15a6 6 0 0 0 0 12V38a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V27a6 6 0 0 0 0-12Z" fill={color} />
      <path d="M78 4V38" stroke={ground} strokeWidth={2} strokeDasharray="3 4" />
      <text x={41} y={28} textAnchor="middle" fontSize={19} fontWeight={800} letterSpacing={1} fill={ground}>{word}</text>
      <path d="M86 12H98M86 20H98M86 28H94" stroke={ground} strokeWidth={2.4} />
    </g>
  );
}
/** A right somebody holds, like a ticket. */
function Tickets() {
  return <><Ticket word="PUT" color={down} place="translate(109 16) rotate(7)" /><Ticket word="CALL" color={up} place="translate(5 27) rotate(-6)" /></>;
}

function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const at = (a: number) => `${n(cx + r * Math.cos(radians(a)))} ${n(cy + r * Math.sin(radians(a)))}`;
  return `M${at(from)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${at(to)}`;
}
function Dial({ x, y, r, hand, angle, children }: { x: number; y: number; r: number; hand: number; angle: number; children: ReactNode }) {
  return (
    <>
      <circle cx={x} cy={y} r={r} fill={panel} stroke={edge} strokeWidth={3} />
      {children}
      <Line d={`M${x} ${y}L${n(x + hand * Math.cos(radians(angle)))} ${n(y + hand * Math.sin(radians(angle)))}`} color={ink} w={2.4} />
      <Dot x={x} y={y} r={3.4} color={ink} />
    </>
  );
}
/** Three instruments: one that swings about a middle, one with two ends, one that only measures size. */
function Dials() {
  return (
    <>
      <Dial x={110} y={42} r={34} hand={22} angle={292}>
        <Line d={arc(110, 42, 25, 150, 222)} color={up} w={6} /><Line d={arc(110, 42, 25, 226, 314)} color={flat} w={6} /><Line d={arc(110, 42, 25, 318, 390)} color={down} w={6} />
      </Dial>
      <Dial x={40} y={46} r={25} hand={14} angle={306}>
        <Line d={arc(40, 46, 17, 180, 268)} color={down} w={5} /><Line d={arc(40, 46, 17, 272, 360)} color={up} w={5} />
      </Dial>
      <Dial x={180} y={46} r={25} hand={13} angle={232}>
        {[150, 180, 210, 240, 270, 300, 330, 360, 390].map((a) => <path key={a} d="M14 0H19.5" transform={`translate(180 46) rotate(${a})`} stroke={mark} strokeWidth={2.2} />)}
      </Dial>
    </>
  );
}

/** A break of structure on the way up, then the first break against the trend. */
function Structure() {
  return (
    <>
      <Line d="M46 34H110" color={up} w={1.8} strokeDasharray={DASH} /><Line d="M118 45H196" color={down} w={1.8} strokeDasharray={DASH} />
      <Line d="M10 72L46 34L70 56L104 14L128 45L150 24L186 74" color={mark} w={2.8} />
      {([[46, 34], [70, 56], [104, 14], [128, 45], [150, 24]] as const).map(([x, y]) => <Dot key={x} x={x} y={y} r={4} color={ink} />)}
      <Ring x={88} y={34} r={6} color={up} /><Ring x={165} y={45} r={6} color={down} />
      <Label x={66} y={27} color={up} size={10}>BOS</Label><Label x={192} y={39} color={down} size={10}>CHoCH</Label>
    </>
  );
}

/** Orders rest above the highs; one wick trades through them and the candle closes back below. */
function Sweep() {
  return (
    <>
      <Band y={10} h={17} opacity={0.28} />
      {Array.from({ length: 12 }, (_, i) => <rect key={i} x={15 + i * 17} y={14 + (i % 2) * 5} width={9} height={3} rx={1.5} fill={mark} />)}
      <Line d="M8 28H212" color={mark} w={1.8} strokeDasharray={DASH} />
      <Candles x={18} step={11.5} w={7.5} color={flat} wick={5} closes={[64, 56, 46, 36, 44, 54, 48, 38, 34, 42, 52, 46, 40]} />
      <Candle x={160} o={41} h={8} l={54} c={48} w={11} />
      <Candles x={175} step={12} w={7.5} color={down} closes={[48, 58, 66, 72]} />
    </>
  );
}

function Gear({ x, y, r, teeth, color, turn = 0 }: { x: number; y: number; r: number; teeth: number; color: string; turn?: number }) {
  return (
    <>
      {Array.from({ length: teeth }, (_, i) => <rect key={i} x={n(x - r * 0.17)} y={n(y - r - 4.5)} width={n(r * 0.34)} height={8} rx={1} fill={color} transform={`rotate(${n(turn + (i * 360) / teeth)} ${x} ${y})`} />)}
      <Dot x={x} y={y} r={r} color={color} /><Dot x={x} y={y} r={n(r * 0.36)} color={ground} />
    </>
  );
}
/** Delta: one wheel turns another. Theta: time runs out. Implied volatility: a premium that is blown up. */
function Greeks() {
  return (
    <>
      <Gear x={32} y={45} r={19} teeth={10} color={flat} /><Gear x={62} y={27.5} r={9.5} teeth={6} color={mark} turn={18} />
      <rect x={88} y={10} width={44} height={5} rx={2.5} fill={edge} /><rect x={88} y={69} width={44} height={5} rx={2.5} fill={edge} />
      <path d="M93 15H127C127 31 114 36 113 42C114 48 127 53 127 69H93C93 53 106 48 107 42C106 36 93 31 93 15Z" fill={panel} />
      <path d="M97.5 25H122.5C120 33 112.5 36 111 42H109C107.5 36 100 33 97.5 25ZM95 69C97 60 104 58 110 54C116 58 123 60 125 69Z" fill={amber} />
      <Line d="M110 42V56" color={amber} w={1.6} />
      <path d="M180 10C195 10 203 21 203 33C203 46 190 56 180 60C170 56 157 46 157 33C157 21 165 10 180 10ZM176 60h8l3 6h-14Z" fill={mark} />
      <Line d="M180 66C176 71 185 73 180 79" color={quiet} w={1.8} /><Line d="M167 27C168 21 172 18 176 17" color={ink} w={2.6} opacity={0.6} />
      <Line d="M151 21C148 28 148 38 151 45M209 21C212 28 212 38 209 45" color={quiet} w={1.8} />
    </>
  );
}

function Step({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return <><Dot x={x} y={y} r={7} color={mark} /><Label x={x} y={y + 3.6} color={ground} size={10}>{children}</Label></>;
}
/** 1 the sweep, 2 the displacement, 3 the break of structure, 4 the return to the zone. */
function Sequence() {
  return (
    <>
      <Line d="M12 54H80" color={quiet} w={1.6} strokeDasharray={DASH} /><Line d="M62 26H134" color={quiet} w={1.6} strokeDasharray={DASH} />
      <Band x={74} y={39} w={136} h={13} />
      <Candles x={16} step={10.5} w={7} color={flat} closes={[38, 46, 50, 42, 34, 42, 49]} />
      <Candle x={80} o={49} h={44} l={70} c={46} w={8} /><Candle x={93} o={46} h={36} l={49} c={39} w={8} /><Candle x={107} o={38} h={11} l={41} c={14} w={11} />
      <Candles x={121} step={12} color={flat} closes={[14, 10, 18, 16, 26, 32, 45]} />
      <Candle x={196} o={45} h={18} l={49} c={22} />
      <Step x={66} y={68}>1</Step><Step x={122} y={36}>2</Step><Step x={92} y={17}>3</Step><Step x={182} y={65}>4</Step>
    </>
  );
}

/** Seven steps in one row: what is done is full, the last one is still waited for, and price comes back to its block. */
function SevenSteps() {
  return (
    <>
      <Line d="M20 64H200" color={edge} w={3} /><Line d="M20 64H172" color={mark} w={3} />
      {[1, 2, 3, 4, 5, 6].map((i) => <Step key={i} x={20 + (i - 1) * 30} y={64}>{i}</Step>)}
      <circle cx={200} cy={64} r={7.5} fill={ground} stroke={mark} strokeWidth={2} strokeDasharray="3 2.5" /><Label x={200} y={67.6} color={mark} size={10}>7</Label>
      <Band x={64} y={31} w={146} h={11} />
      <Line d="M12 24L24 34L36 28L48 40L60 32L72 42L84 24L96 28L112 8L128 12L144 7L160 17L176 14L200 31" color={quiet} w={2} />
      <Line d="M200 31L192.5 29M200 31L198 23" color={mark} w={2} />
    </>
  );
}

/** The last down candle before the move, its range carried to the right, and the return into it. */
function OrderBlock() {
  return (
    <>
      <Band x={64} y={46} w={146} h={20} opacity={0.28} /><Line d="M64 46H210M64 66H210" color={mark} w={1.6} />
      <Candles x={17} step={12} color={flat} closes={[34, 42, 38, 50]} />
      <Candle x={65} o={50} h={46} l={66} c={62} w={11} />
      <rect x={57.5} y={44} width={15} height={24} rx={2} fill="none" stroke={mark} strokeWidth={2.4} />
      <Candle x={83} o={60} h={38} l={63} c={41} w={10} /><Candle x={97} o={41} h={20} l={44} c={23} w={10} /><Candle x={111} o={23} h={9} l={26} c={12} w={10} />
      <Candles x={126} step={12.5} color={flat} closes={[12, 18, 16, 26, 34, 42, 50]} />
      <Candle x={201} o={50} h={24} l={56} c={28} />
    </>
  );
}

/** From the high of the first candle to the low of the third: 51 up to 31. */
function Gap() {
  return (
    <>
      <Band x={58} y={31} w={148} h={20} /><Line d="M58 31H206M58 51H206" color={mark} w={1.6} strokeDasharray={DASH} />
      <Candle x={58} o={69} h={51} l={76} c={57} w={18} /><Candle x={100} o={62} h={12} l={66} c={18} w={18} /><Candle x={142} o={26} h={7} l={31} c={12} w={18} />
      <Label x={180} y={45} size={12}>gap</Label>
    </>
  );
}

function Coins({ x, count, toWin = 0 }: { x: number; count: number; toWin?: number }) {
  return Array.from({ length: count }, (_, i) => {
    const y = 68 - i * 8;
    if (i >= count - toWin) return <rect key={i} x={x - 17} y={y} width={34} height={7} rx={3.5} fill="none" stroke={mark} strokeWidth={1.7} strokeDasharray="3 2.5" />;
    return <g key={i}><rect x={x - 17} y={y} width={34} height={7} rx={3.5} fill={amber} /><rect x={x - 17} y={y} width={34} height={2.2} rx={1.1} fill={ink} opacity={0.25} /></g>;
  });
}
/** Eight coins, half lost, and the four to win back: a 50% loss needs a 100% gain. */
function Drawdown() {
  return (
    <>
      <rect x={8} y={76} width={204} height={3} rx={1.5} fill={edge} />
      <Coins x={40} count={8} /><Coins x={110} count={4} /><Coins x={180} count={8} toWin={4} />
      <Line d="M62 26C78 26 84 30 88 40M88 40L81.5 36.5M88 40L90.5 33" color={down} w={2.2} />
      <Line d="M132 50C142 50 152 46 157 34M157 34L150.5 37.5M157 34L160 41" color={up} w={2.2} />
    </>
  );
}

/** By lesson id. A test holds the keys equal to the lessons there are. */
export const LESSON_ART: Readonly<Record<string, () => ReactNode>> = {
  'candlestick-anatomy': CandleAnatomy,
  'candlestick-patterns': CandleShapes,
  'support-resistance': Zones,
  'trend-basics': Trend,
  'risk-basics': RiskBox,
  'options-basics': Tickets,
  'indicators-core': Dials,
  'market-structure': Structure,
  liquidity: Sweep,
  'options-greeks': Greeks,
  'smc-framework': Sequence,
  'order-blocks': OrderBlock,
  'fair-value-gaps': Gap,
  'risk-advanced': Drawdown,
  'institutional-steps': SevenSteps,
};

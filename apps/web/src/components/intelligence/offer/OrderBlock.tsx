'use client';

import { useState, type CSSProperties } from 'react';
import { cn } from '@startova/ui';
import { BLOCK, BLOCK_STEPS, IDEAS, orderBlockDay, type BlockStep, type Idea } from '@/lib/intelligence/offer/sample';
import { BIG, Band, Candles, PAD, Plot, candles } from './draw';

const W = 800;
const H = 340;
const HIGHEST = 110.6;
const LOWEST = 94.4;
const x = (i: number) => 18 + i * 34;
const y = (v: number) => 14 + ((HIGHEST - v) / (HIGHEST - LOWEST)) * 312;
const EDGE = x(BLOCK.from) - 14;

const across = (px: number) => `${((px / W) * 100).toFixed(1)}%`;
const under = (v: number) => `calc(${((y(v) / H) * 100).toFixed(1)}% + 8px)`;
type Word = { text: string; tone: string; at: CSSProperties };
const patch = (text: string, tone = 'text-accent'): Word => ({ text, tone, at: { left: across(x(4)), top: under(BLOCK.bottom) } });
const right = (text: string, tone: string): Word => ({ text, tone, at: { right: 4, top: under(BLOCK.bottom) } });
const WORDS: Record<BlockStep['key'], readonly Word[]> = {
  rests: [patch('Small, quiet candles', 'text-text')],
  leaves: [patch('The order block'), { text: 'The fast move away', tone: 'text-up-text', at: { left: across(x(12)), top: under(105.5) } }],
  returns: [patch('The order block'), right('First visit', 'text-text')],
  holds: [patch('The order block'), right('Touched, then turned', 'text-up-text')],
  breaks: [patch('The far side', 'text-down-text'), { text: 'Closed beyond it', tone: 'text-down-text', at: { right: '25%', top: under(97) } }],
};
const GROUND: Record<BlockStep['key'], string> = { rests: 'bg-hover', leaves: 'bg-up-bg', returns: 'bg-accent-bg', holds: 'bg-up-bg', breaks: 'bg-down-bg' };

/** What an order block is, in five steps on one sample day. The engine that finds the real ones is asked about this day in sample.test.ts. */
export function OrderBlock() {
  const [at, setAt] = useState(1);
  const step = BLOCK_STEPS[at]!;
  const broken = step.key === 'breaks';
  const d = candles(orderBlockDay(step.ending).slice(0, step.candles), x, y, 20);
  return (
    <Band id="order-block" title="First, the idea behind it: the order block" lead="An order block is the small, quiet patch of candles that price sat in just before it left fast. Traders watch it because price often comes back to visit it. It is easy to spot afterwards and hard to track across every F&O stock, so the agents do the tracking.">
      <div role="group" aria-label="The life of an order block" className="grid grid-cols-5 max-[760px]:grid-cols-2">
        {BLOCK_STEPS.map((s, i) => (
          <button key={s.key} type="button" data-testid="offer-block-step" data-key={s.key} aria-pressed={i === at} onClick={() => setAt(i)} className="min-h-[48px] border-t-[3px] border-border2 px-3 text-left text-[14px] font-semibold hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">{s.name}</button>
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_300px] gap-8 pt-4 max-[1000px]:grid-cols-1 max-[1000px]:gap-4">
        <Plot w={W} h={H} label={`Sample candles. ${step.title}. ${step.text}`} className="h-[340px] max-[760px]:h-[250px]" words={WORDS[step.key].map((t) => <span key={t.text} style={t.at} className={cn('absolute max-w-[46%] bg-bg px-1 text-[14px] font-semibold leading-tight', t.tone)}>{t.text}</span>)}>
          <rect x={EDGE} y={y(BLOCK.top)} width={step.key === 'rests' ? 96 : W - EDGE} height={y(BLOCK.bottom) - y(BLOCK.top)} fill={broken ? 'var(--red)' : step.key === 'rests' ? 'var(--border)' : 'var(--accent)'} fillOpacity={step.key === 'rests' ? 0.5 : 0.2} />
          {broken && <path d={`M${EDGE} ${y(BLOCK.bottom)}H${W}`} stroke="var(--red)" strokeWidth="2" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />}
          <Candles d={d} />
        </Plot>
        <div aria-live="polite" data-testid="offer-block-words">
          <h3 className="text-[21px] font-bold leading-tight">{step.title}</h3>
          <p className="pt-2 text-[15px]">{step.text}</p>
          <p className={cn('mt-4 px-3.5 py-3', GROUND[step.key])}><span className="block text-[13px]">What the app says</span><b className="text-[17px]">{step.state}</b></p>
          <p className="pt-3.5 text-[13px] text-muted">Sample data. In the app an order block is called a setup. This example rises; a falling one is the same picture upside down.</p>
        </div>
      </div>
    </Band>
  );
}

const ideaY = (v: number) => 114 - v * 10.6;
function IdeaPicture({ idea }: { idea: Idea }) {
  const gap = 226 / idea.candles.length;
  const at = (i: number) => 8 + (i + 0.5) * gap;
  const [, second] = idea.candles[2]!;
  const mark = {
    // the high of the third candle, which a later close goes past
    break: <path d={`M${at(2)} ${ideaY(second)}H${at(8)}`} stroke="var(--text)" strokeWidth="2" strokeDasharray="6 4" />,
    // from the high before the fast candle to the low after it
    gap: <rect x={at(3)} y={ideaY(idea.candles[4]![2])} width={236 - at(3)} height={ideaY(second) - ideaY(idea.candles[4]![2])} fill="var(--accent)" fillOpacity=".22" />,
    sweep: <path d={`M${at(2)} ${ideaY(idea.candles[2]![2])}H${at(9)}`} stroke="var(--text)" strokeWidth="2" strokeDasharray="6 4" />,
    average: <path d={idea.candles.reduce((r, c, i) => { const sum = r.sum + (c[1] + c[2] + c[3]) / 3; return { sum, d: `${r.d}${i ? 'L' : 'M'}${at(i).toFixed(1)} ${ideaY(sum / (i + 1)).toFixed(1)}` }; }, { sum: 0, d: '' }).d} fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinejoin="round" />,
  }[idea.key];
  return <svg viewBox="0 0 240 120" role="img" aria-label={`Sample picture: ${idea.name}`} data-stage="light" className="stage block w-full rounded-control">{idea.key === 'gap' && mark}<Candles d={candles(idea.candles, at, ideaY, 13)} />{idea.key !== 'gap' && mark}</svg>;
}

export function Ideas() {
  return (
    <section aria-label="What else the agents look for" className={cn(PAD, 'py-9')}>
      <h2 className={cn(BIG, '!text-[24px]')}>Four more things the agents look for around it</h2>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(230px,100%),1fr))] gap-x-[22px] gap-y-5 pt-4">
        {IDEAS.map((i) => <div key={i.key}><IdeaPicture idea={i} /><h3 className="pt-2.5 text-[16px] font-semibold">{i.name}</h3><p className="text-[14px] text-muted">{i.text}</p></div>)}
      </div>
    </section>
  );
}

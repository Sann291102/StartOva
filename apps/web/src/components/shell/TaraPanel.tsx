'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Button, LineIcon, TaraStar, Tag, TextInput, cn } from '@startova/ui';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { useAssistant, type AssistantTurn } from '@/lib/assistant/useAssistant';
import { aiUsageLine, useAiUsage } from '@/lib/query/useAiUsage';
import { useVoiceInput } from '@/lib/assistant/useVoiceInput';
import { useVoiceOutput } from '@/lib/assistant/useVoiceOutput';
import { NARRATION_MODES } from '@/lib/assistant/narration';
import { chartContextLine } from '@/lib/assistant/chartContextLine';
import { appliedLayerNames } from '@/lib/charts/appliedLayers';
import { useTaraMotion } from '@/lib/charts/motion/store';
import {
  ASSISTANT_DISCLAIMER,
  ASSISTANT_NAME,
} from '@/lib/assistant/identity';
import { MicIcon, SpeakerIcon, SpeakerOffIcon } from './icons';

/**
 * Tara's panel (boards "Tara-States" and, on a phone, "Phone-Tara", where she takes
 * the whole screen). She resolves what is typed or said in `lib/assistant/` and
 * carries it out through `useAssistant`: opens pages and contracts, changes the
 * layout, reads prices, draws on the chart. She has no action that places,
 * changes or cancels an order.
 *
 * Her face says her state: ready, listening, speaking, a calm no, not connected.
 * Amber is a limit or a question, never an error.
 */

/** Quick chips — every one is a real command the resolver handles. */
const QUICK_CHIPS = [
  'What is NIFTY 50 trading at',
  'RELIANCE day range',
  'Show the option chain',
  'What can you do',
];

/** With a chart in front of the person, what she can do on it comes first. */
const CHART_CHIPS = ['Draw support and resistance', 'Draw the trend line', 'Explain this chart', 'What can you do'];

export default function TaraPanel() {
  const open = useWorkspaceStore((s) => s.aiDockOpen);
  const setOpen = useWorkspaceStore((s) => s.setAiDockOpen);
  const mode = useWorkspaceStore((s) => s.assistantMode);
  const setMode = useWorkspaceStore((s) => s.setAssistantMode);
  const reduce = useReducedMotion();
  const { turns, personaName, send, confirmPlan, cancelPlan } = useAssistant();
  const displayName = personaName || ASSISTANT_NAME;

  /**
   * The chart she is reading, read straight from the store rather than passed
   * down. Both fields are published by whichever chart is mounted and cleared
   * when it unmounts, so this line follows the user around the app without
   * any page having to know the dock exists.
   */
  const chartContext = useWorkspaceStore((s) => s.chartContext);
  const chartDrawings = useWorkspaceStore((s) => s.chartDrawings);
  // The two slots are published by separate effects, so for one render after a
  // timeframe switch they can disagree — the new context beside the old
  // chart's drawings. Pairing them only when the keys match means the worst
  // that line ever shows is "nothing applied" for a frame, instead of 15m
  // levels captioned as 1H.
  const applied =
    chartContext && chartDrawings?.seriesKey === chartContext.seriesKey
      ? appliedLayerNames(chartDrawings.drawings)
      : [];
  const chartLine = chartContextLine(chartContext, applied);

  /** Her star is drawing: the words of that answer wait until the picture is complete. */
  const star = useTaraMotion();
  const drawing = star.playing;
  const motionOn = useWorkspaceStore((s) => s.assistantMotion);
  const setMotionOn = useWorkspaceStore((s) => s.setAssistantMotion);
  const [draft, setDraft] = useState('');
  const question = useWorkspaceStore((s) => s.assistantQuestion);
  const clearQuestion = useWorkspaceStore((s) => s.askAssistant);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Today's AI allowance, as the server counts it. Re-read whenever a turn
  // finishes, so the line under the input never runs on a browser-side count.
  const usage = useAiUsage(open);
  const refetchUsage = usage.refetch;
  // Keyed on the newest turn's final state: a reply that finishes streaming
  // changes this key even though the number of turns does not.
  const lastTurn = turns[turns.length - 1];
  const settledKey = lastTurn && !lastTurn.streaming ? `${turns.length}:${lastTurn.id}:${lastTurn.text}` : null;
  useEffect(() => {
    if (open && settledKey) void refetchUsage();
  }, [open, settledKey, refetchUsage]);
  const usageLine = aiUsageLine(usage.data);

  // Keep the newest turn in view — the trace lines mean an answer is often
  // several lines tall, so without this the reply scrolls off as it renders.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, drawing]);

  function submit(text: string) {
    send(text);
    setDraft('');
  }

  // Asked from the search window: sent once.
  useEffect(() => {
    if (!question) return;
    clearQuestion(null);
    send(question);
  }, [question, clearQuestion, send]);

  // Speaking sends straight through rather than filling the box and waiting
  // for Enter — someone who just spoke a command has already committed to it,
  // and making them reach for the keyboard to confirm defeats the point.
  const voice = useVoiceInput((text) => submit(text));

  /**
   * Tara's voice. Off until asked for, and persisted, because an app that
   * starts talking unprompted in an open-plan office gets muted permanently.
   * Silent narration mode suppresses it too — "don't narrate" includes "don't
   * say it out loud".
   */
  const speechOn = useWorkspaceStore((s) => s.assistantSpeech);
  const setSpeechOn = useWorkspaceStore((s) => s.setAssistantSpeech);
  const speech = useVoiceOutput(speechOn && mode !== 'silent');

  // Speak each NEW assistant turn once. Keyed on turn id rather than on the
  // array, or every unrelated re-render would replay the last reply.
  const spokenRef = useRef<string | null>(null);
  useEffect(() => {
    const last = turns[turns.length - 1];
    if (!last || last.role !== 'assistant') return;
    if (last.streaming || last.text === 'Working that out…') return;
    if (last.draws && drawing) return;
    if (spokenRef.current === last.id) return;
    spokenRef.current = last.id;
    // The greeting is not spoken: the dock opens on a click, and a voice
    // arriving unprompted from a click is startling.
    if (last.id === 'greeting') return;
    speech.speak(last.text);
  }, [turns, speech, drawing]);

  const said = lastTurn?.role === 'assistant' && !lastTurn.streaming ? lastTurn : null;
  const cutOff = said?.fault === 'unreachable';
  const face = voice.listening ? 'listen' : speech.speaking ? 'speak' : cutOff ? 'off' : said?.intent === 'refusal' || said?.fault === 'quota' ? 'no' : 'smile';
  /** On a phone the chart stays on top while they talk about it, and she takes the lower half. */
  const beside = !!chartContext?.drawable && (drawing || !!lastTurn?.draws);
  /** The last thing the person asked, for "Try again". */
  const lastAsked = [...turns].reverse().find((t) => t.role === 'user')?.text;
  const small = 'grid h-8 min-w-8 place-items-center rounded-control text-muted hover:bg-hover hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:h-11 max-[760px]:min-w-11';

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.aside
            key="ai-dock"
            role="dialog"
            aria-label={`${displayName} assistant`}
            initial={reduce ? { opacity: 0 } : { opacity: 0, x: 24, y: 8 }}
            animate={{ opacity: 1, x: 0, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, x: 24, y: 8 }}
            transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
            /**
             * z-[120] — ABOVE the discipline gate (z-[110]).
             *
             * The gate is a full-screen `fixed inset-0` overlay, so at z-50 the
             * assistant was not merely behind it, it was unreachable: the FAB
             * could not be clicked, the input could not be typed into, and the
             * mic could not be pressed. Whenever a discipline session was
             * required, the AI simply did not respond — which reads exactly like
             * a broken assistant rather than a deliberate gate.
             *
             * The gate exists to make someone set limits BEFORE TRADING. The
             * assistant cannot place, modify or cancel an order — that is
             * structural (AssistantAction has no order variant) — so nothing it
             * can do bypasses the gate's purpose. Asking "what is NIFTY trading
             * at", or "what is this screen asking me for", while the gate is up
             * is safe, and being unable to is just a dead product.
             *
             * The gate still blocks everything it is meant to: the workspace,
             * the order ticket, the command palette. Only the observation-only
             * assistant sits above it.
             */
            className={cn('fixed bottom-5 right-5 z-[120] flex h-[560px] max-h-[calc(100dvh-40px)] w-[380px] flex-col overflow-hidden rounded-[14px] border border-accent bg-card text-[13px] text-text shadow-elev3 max-[760px]:inset-x-0 max-[760px]:bottom-0 max-[760px]:max-h-none max-[760px]:w-full max-[760px]:rounded-none max-[760px]:border-0 max-[760px]:bg-bg', beside ? 'max-[760px]:h-[46dvh] max-[760px]:!border-t' : 'max-[760px]:h-dvh')}
          >
            <header className="flex items-center gap-[9px] border-b border-border px-3.5 py-[11px] max-[760px]:bg-card max-[760px]:px-2 max-[760px]:py-1.5">
              <button type="button" onClick={() => setOpen(false)} aria-label="Back" className={cn(small, 'min-[761px]:hidden')}><LineIcon name="left" size={18} /></button>
              <span className="tara-round grid h-[38px] w-[38px] shrink-0 place-items-center rounded-card !shadow-none">
                <TaraStar size={31} face={face} />
              </span>
              <div className="min-w-0 flex-1">
                <b className="block truncate text-[14px] leading-tight">{displayName}</b>
                <span role="status" className="flex items-center gap-1.5 text-[12px] text-muted">
                  <span aria-hidden="true" className={cn('h-[7px] w-[7px] rounded-full', cutOff ? 'bg-flat' : 'bg-up')} />
                  {cutOff ? 'Not connected' : voice.listening ? 'Listening' : speech.speaking ? 'Speaking' : 'Online'}
                </span>
              </div>
              {speech.supported && speech.hasVoice && (
                <button
                  type="button"
                  onClick={() => {
                    if (speechOn) speech.cancel();
                    setSpeechOn(!speechOn);
                  }}
                  aria-label={speechOn ? `Mute ${displayName}` : `Let ${displayName} speak`}
                  aria-pressed={speechOn}
                  title={speech.voiceName ? `Voice: ${speech.voiceName}` : undefined}
                  className={cn(small, speechOn && 'text-accent')}
                >
                  {speechOn ? <SpeakerIcon className="h-4 w-4" /> : <SpeakerOffIcon className="h-4 w-4" />}
                </button>
              )}
              <button type="button" onClick={() => setOpen(false)} aria-label="Close assistant" className={cn(small, 'max-[760px]:hidden')}><LineIcon name="close" /></button>
            </header>

            {/* What she is looking at.

                This is the visible half of the chart-context work: the user
                can read it and check it against the chart beside them, which
                is the only way "Tara knows which chart you're on" is a claim
                rather than an assertion. It is also where an embed announces
                itself as undrawable BEFORE a command is typed. */}
            {/* WRAPS, never truncates. This started as a single `truncate`
                line, which in the real 380px dock cut the embed sentence to
                "TradingView's chart — I can't rea…" and the applied list to
                "Support …". Both halves that were lost are the ones that
                carry the warning; a line whose whole job is to be checkable
                against the screen cannot have its qualifier clipped off. Two
                short lines at 10px cost nothing. `items-start` keeps the dot
                on the first of them. */}
            <div
              className="flex items-start gap-[7px] border-b border-border px-3.5 py-[7px] text-[12px] leading-[1.4] text-muted"
              title="The chart Tara is reading right now"
            >
              {/* The dot is decorative: it repeats, in colour, the thing the
                  sentence beside it already says in words. The sentence is the
                  label, carried in the text rather than in `aria-label`, so a
                  screen reader reads the same string the sighted user checks —
                  and so the journey can assert on it. The `title` above is a
                  pointer affordance only; it is not announced reliably and is
                  not relied on for anything. */}
              <span
                aria-hidden
                className={cn(
                  // `mt-[3px]` centres the dot on the first LINE, not on a
                  // block that may now be two lines tall.
                  'mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full',
                  chartContext?.surface === 'native' ? 'bg-accent' : 'bg-flat',
                )}
              />
              <span className="sr-only">Chart Tara is reading: </span>
              <span>{chartLine}</span>
            </div>

            {/* Narration mode (AI-OPERATING-SYSTEM.md §9). Persisted in the
                workspace store, so it is set once and not per session. */}
            <div
              role="radiogroup"
              aria-label="How much the assistant explains"
              className={cn('flex items-center gap-1 border-b border-border px-3 py-[7px]', beside && 'max-[760px]:hidden')}
            >
              {NARRATION_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={mode === m.id}
                  title={m.hint}
                  onClick={() => setMode(m.id)}
                  className={cn(
                    'rounded-full px-[11px] py-1 text-[12px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[36px]',
                    mode === m.id
                      ? 'bg-fill text-fill-on'
                      : 'text-muted hover:bg-hover hover:text-text',
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <label className={cn('flex cursor-pointer items-center gap-2 border-b border-border px-3.5 py-[7px] text-[12px] text-muted max-[760px]:min-h-[36px]', beside && 'max-[760px]:hidden')}>
              <input type="checkbox" checked={!motionOn} onChange={(e) => setMotionOn(!e.target.checked)} className="h-3.5 w-3.5 accent-[var(--fill)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" />
              Draw at once, without the moving star
            </label>

            <div ref={scrollRef} aria-live="polite" className="flex flex-1 flex-col gap-2.5 overflow-auto p-3.5">
              {turns.map((turn) => (
                <Turn
                  key={turn.id}
                  turn={turn}
                  doing={turn === lastTurn && turn.draws && drawing ? `Working on the chart, ${star.step} of ${star.of}` : undefined}
                  tookOver={turn === lastTurn && !!turn.draws && !drawing && star.ended === 'person'}
                  onConfirm={() => confirmPlan(turn.id)}
                  onCancel={() => cancelPlan(turn.id)}
                  onRetry={turn === lastTurn && lastAsked ? () => submit(lastAsked) : undefined}
                />
              ))}
              {turns.length <= 1 && (
                <p className="flex items-start gap-[7px] text-[12px] text-muted">
                  <Tag tone="accent">Beta</Tag>
                  Prices, voice, app control and chart drawings are live
                </p>
              )}
            </div>

            <div className={cn('flex flex-wrap gap-1.5 px-3.5 pb-[9px]', beside && 'max-[760px]:hidden')}>
              {(chartContext?.drawable ? CHART_CHIPS : QUICK_CHIPS).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => submit(c)}
                  className="rounded-full border border-border2 px-2.5 py-1 text-[12px] font-semibold text-muted hover:border-accent hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[36px]"
                >
                  {c}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit(draft);
              }}
              className="flex items-center gap-[7px] border-t border-border px-3 py-2.5 max-[760px]:bg-card"
            >
              <TextInput
                aria-label={`Message ${displayName}`}
                placeholder={voice.listening ? 'Listening…' : `Ask ${displayName}…`}
                value={voice.interim || draft}
                onChange={(e) => setDraft(e.target.value)}
                className={cn('min-w-0 flex-1 !bg-bg', voice.listening && '!border-accent')}
              />

              {/* Hidden entirely where the browser has no SpeechRecognition
                  (Firefox) rather than rendered as a button that does nothing. */}
              {voice.supported && (
                <button
                  type="button"
                  onClick={() => (voice.listening ? voice.stop() : voice.start())}
                  aria-label={voice.listening ? 'Stop listening' : `Speak to ${displayName}`}
                  aria-pressed={voice.listening}
                  className={cn(
                    'grid h-[38px] w-[38px] shrink-0 place-items-center rounded-control border focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:h-11 max-[760px]:w-11',
                    voice.listening ? 'border-accent text-accent' : 'border-border2 text-muted hover:border-accent hover:text-accent',
                  )}
                >
                  <MicIcon className="h-4 w-4" />
                </button>
              )}
              <Button type="submit" disabled={!draft.trim()} className="min-h-[38px] !px-3 max-[760px]:min-h-[44px]">Send</Button>
            </form>
            {usageLine && (
              <p data-testid="ai-usage-line" className="px-3.5 pb-[7px] text-[12px] text-muted max-[760px]:bg-card">
                {usageLine}
              </p>
            )}
            {voice.error && (
              <p className="border-t border-border px-3.5 py-2 text-[12px] text-amber">
                {voice.error}
              </p>
            )}
            <p className="border-t border-border px-3.5 pb-[9px] pt-[7px] text-[12px] text-muted max-[760px]:bg-card">
              {ASSISTANT_DISCLAIMER}
            </p>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * One transcript turn. Refusals get a distinct (warning-toned) treatment rather
 * than reading like a normal answer — a boundary should look like a boundary,
 * not like a failure to understand.
 */
function Turn({ turn, doing, tookOver, onConfirm, onCancel, onRetry }: { turn: AssistantTurn; doing?: string; tookOver?: boolean; onConfirm: () => void; onCancel: () => void; onRetry?: () => void }) {
  if (turn.role === 'user') {
    return <p className="max-w-[85%] self-end rounded-[12px] rounded-br-[3px] bg-fill px-3 py-2 text-fill-on">{turn.text}</p>;
  }
  // A screen reader gets the answer when it is there, not every step of the star.
  if (doing) return <p aria-hidden="true" data-testid="tara-doing" className="flex items-center gap-2 px-1 py-1 text-muted"><TaraStar size={18} />{doing}</p>;
  const limit = turn.intent === 'refusal' || turn.fault;
  return (
    <div className="flex max-w-[92%] flex-col gap-[5px]">
      <div className={cn('rounded-[12px] rounded-tl-[3px] border px-3 py-2', limit ? 'border-amber bg-amber-bg' : 'border-border bg-bg max-[760px]:bg-card')}>
        {turn.text.split('\n').map((line, i) => (
          <p key={i} className={cn(line === '' && 'h-2', 'whitespace-pre-wrap')}>
            {renderInlineBold(line)}
          </p>
        ))}
        {turn.streaming && <span aria-hidden="true" className="ml-0.5 inline-block h-3.5 w-1.5 bg-fill align-middle motion-safe:animate-pulse" />}
      </div>
      {tookOver && <p className="pl-1 text-[12px] text-muted">You moved the chart, so I finished at once.</p>}
      {turn.fault === 'unreachable' && onRetry && <Button variant="outline" size="sm" className="self-start" onClick={onRetry}>Try again</Button>}

      {/* The plan is shown in full BEFORE anything runs (lib/assistant/safety.ts). */}
      {turn.pendingPlan && (
        <div className="rounded-card border border-amber bg-amber-bg p-[11px]">
          <b className="text-[12px] text-amber">Confirm before I run this</b>
          <ol className="flex flex-col gap-1 pb-2.5 pt-1.5">
            {turn.pendingPlan.steps.map((s, i) => <li key={s.id}>{i + 1}. {s.describe}</li>)}
          </ol>
          <div className="flex gap-2">
            <Button size="sm" onClick={onConfirm}>Yes, do it</Button>
            <Button size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
          </div>
        </div>
      )}

      {turn.steps && turn.steps.length > 0 && (
        <ul className="flex flex-col gap-0.5 pl-1 text-[12px] text-muted">
          {turn.steps.map((s, i) => <li key={i}><span aria-hidden="true" className="text-accent">›</span> {s}</li>)}
        </ul>
      )}
      {turn.disclaimer && <p className="pl-1 text-[12px] text-muted">Observations only, never investment advice.</p>}
    </div>
  );
}

/** Minimal `**bold**` support — the capability reply uses it for section heads.
 *  Deliberately not a markdown renderer; the assistant emits plain text. */
function renderInlineBold(line: string) {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((p, i) =>
    p.startsWith('**') && p.endsWith('**') ? (
      <strong key={i} className="font-bold">
        {p.slice(2, -2)}
      </strong>
    ) : (
      <span key={i}>{p}</span>
    ),
  );
}

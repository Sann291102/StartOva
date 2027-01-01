'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { LineIcon, TaraStar, TextInput, cn } from '@startova/ui';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { shownTurns, useAssistant } from '@/lib/assistant/useAssistant';
import { aiUsageLine, useAiUsage } from '@/lib/query/useAiUsage';
import { statusWords } from '@/lib/assistant/faults';
import { useVoiceInput } from '@/lib/assistant/useVoiceInput';
import { useVoiceOutput } from '@/lib/assistant/useVoiceOutput';
import { chartContextLine } from '@/lib/assistant/chartContextLine';
import { appliedLayerNames } from '@/lib/charts/appliedLayers';
import { useTaraMotion } from '@/lib/charts/motion/store';
import {
  ASSISTANT_DISCLAIMER,
  ASSISTANT_NAME,
} from '@/lib/assistant/identity';
import { HistoryIcon, MicIcon, PlusIcon, SendIcon, SpeakerIcon, SpeakerOffIcon } from './icons';
import { useModelChoice } from '@/lib/assistant/modelChoice';
import { History } from './tara/History';
import { ModelButton, Models } from './tara/Models';
import { Turn } from './tara/Turn';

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

/**
 * Three examples under an empty conversation, and nowhere else. They show what kind of
 * sentence she understands; talking to her is done in the box.
 */
const EXAMPLES = ['What is NIFTY 50 trading at', 'Why did the market move today?', 'What can you do'];
const CHART_EXAMPLES = ['Explain this chart', 'Draw support and resistance', 'What changed on this chart?'];

export default function TaraPanel() {
  const open = useWorkspaceStore((s) => s.aiDockOpen);
  const setOpen = useWorkspaceStore((s) => s.setAiDockOpen);
  const mode = useWorkspaceStore((s) => s.assistantMode);
  const reduce = useReducedMotion();
  const { turns, personaName, send, talkId, openConversation, newConversation, confirmPlan, cancelPlan } = useAssistant();
  const [looking, setLooking] = useState(false);
  const choice = useModelChoice(open);
  const [choosing, setChoosing] = useState(false);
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
  const shown = shownTurns(turns), newest = shown.at(-1);

  // Keep the newest turn in view. An answer that is taller than the panel is read
  // from its first line, so then the question goes to the top and not the end to the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    const asked = el?.querySelectorAll<HTMLElement>('[data-asked]'), last = asked?.[asked.length - 1];
    if (el) el.scrollTop = last ? last.offsetTop - el.offsetTop - 12 : el.scrollHeight;
  }, [turns, drawing, looking]);

  function submit(text: string) {
    setLooking(false);
    setChoosing(false);
    send(text);
    setDraft('');
  }

  // Asked from the search window: sent once.
  useEffect(() => {
    if (!question) return;
    clearQuestion(null);
    setLooking(false);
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
    if (last.streaming || last.thinking || last.restored) return;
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
  const face = voice.listening ? 'listen' : speech.speaking ? 'speak' : cutOff ? 'off' : said?.intent === 'refusal' || said?.fault ? 'no' : 'smile';
  /** On a phone the chart stays on top while they talk about it, and she takes the lower half. */
  const beside = !!chartContext?.drawable && (drawing || !!lastTurn?.draws);
  // So the chart has to be in the upper half: with the star, drawn at once, and on a chart that was only just built.
  const besideOf = open && beside ? `${chartContext?.seriesKey}:${lastTurn?.id}` : null;
  useEffect(() => {
    if (besideOf && window.matchMedia('(max-width: 760px)').matches) document.querySelector('[data-chart-engine="vela"]')?.scrollIntoView({ block: 'start' });
  }, [besideOf]);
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
                  <span aria-hidden="true" className={cn('h-[7px] w-[7px] rounded-full', cutOff ? 'bg-flat' : said?.fault === 'no-ai' ? 'bg-amber' : 'bg-up')} />
                  {cutOff || (!voice.listening && !speech.speaking) ? statusWords(said?.fault) : voice.listening ? 'Listening' : 'Speaking'}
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
              <button type="button" onClick={() => { newConversation(); setLooking(false); }} disabled={turns.length <= 1 && !looking} aria-label="New conversation" title="New conversation" className={cn(small, 'disabled:opacity-40')}><PlusIcon className="h-4 w-4" /></button>
              <button type="button" onClick={() => { setLooking(!looking); setChoosing(false); }} aria-label="Conversations" aria-pressed={looking} title="Conversations" className={cn(small, looking && 'bg-hover text-accent')}><HistoryIcon className="h-4 w-4" /></button>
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

            {choosing ? <Models choice={choice} name={displayName} onDone={() => setChoosing(false)} /> : looking ? <History current={talkId} onOpen={async (id) => { const ok = await openConversation(id); if (ok) setLooking(false); return ok; }} onDeleted={(id) => { if (id === talkId) newConversation(); }} /> : (
            <div ref={scrollRef} aria-live="polite" className="flex flex-1 flex-col gap-3.5 overflow-auto p-3.5">
              {shown.map((turn) => (
                <Turn
                  key={turn.id}
                  turn={turn}
                  doing={turn === newest && turn.draws && drawing ? `Working on the chart, ${star.step} of ${star.of}` : undefined}
                  tookOver={turn === newest && !!turn.draws && !drawing && star.ended === 'person'}
                  onConfirm={() => confirmPlan(turn.id)}
                  onCancel={() => cancelPlan(turn.id)}
                  onRetry={turn === newest && lastAsked ? () => submit(lastAsked) : undefined}
                />
              ))}
              {turns.length <= 1 && (
                <ul aria-label="Examples" className="flex flex-col items-start gap-0.5">
                  {(chartContext?.drawable ? CHART_EXAMPLES : EXAMPLES).map((c) => (
                    <li key={c}><button type="button" onClick={() => submit(c)} className="-ml-2 rounded-control px-2 py-1 text-left text-muted hover:bg-hover hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[40px]">{c}</button></li>
                  ))}
                </ul>
              )}
            </div>
            )}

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
              <button type="submit" disabled={!draft.trim()} aria-label="Send" className="grid h-[38px] w-[38px] shrink-0 place-items-center rounded-control bg-fill text-fill-on focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40 max-[760px]:h-11 max-[760px]:w-11"><SendIcon className="h-4 w-4" /></button>
            </form>
            {voice.error && <p role="alert" className="px-3.5 pb-2 text-[12px] text-amber">{voice.error}</p>}
            {choice.allowed && <div className="px-3 pb-1.5 max-[760px]:bg-card"><ModelButton choice={choice} open={choosing} onPress={() => { setChoosing(!choosing); setLooking(false); if (!choosing) choice.reload(); }} /></div>}
            <p className="px-3.5 pb-2.5 text-[12px] leading-[1.4] text-muted max-[760px]:bg-card">
              {ASSISTANT_DISCLAIMER}
              {usageLine && <> · <span data-testid="ai-usage-line">{usageLine}</span></>}
            </p>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}

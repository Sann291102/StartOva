import { rememberStep } from '../charts/taraSteps';
import { useWorkspaceStore } from '../store/workspaceStore';
import { SETUP_SOURCE, setupInWords } from '../trade/setup';
import { openSetup, type SetupHand } from '../trade/setupHand';
import { drawingsOn, foundNothing, foundSomething, hasDrawn, type Answer } from './chartHands';

/** The trade is read from the server first, and she moves closer to it before she draws. Together less than the check after a plan waits. */
const READ_MS = 5_000, DRAWN_MS = 8_000, LOOK_MS = 100;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * "Draw the setup": the trade an agent has made, on the chart it was made on. She draws no
 * other position. Whatever keeps it off the chart, she says it.
 */
export async function agentSetup(op: 'draw' | 'remove', answer: Answer): Promise<void> {
  const store = () => useWorkspaceStore.getState();
  if (op === 'remove') {
    const key = store().chartSeries?.seriesKey;
    if (!key || !hasDrawn(key, SETUP_SOURCE)) { answer('The setup of an agent’s trade is not drawn on this chart.', ['None of it here']); return; }
    rememberStep({ seriesKey: key, before: drawingsOn(key) });
    store().replaceChartDrawingsBySource(key, SETUP_SOURCE, []);
    answer('The setup is gone from the chart. The trade itself is untouched. Say “draw the setup” to have it back.', ['Removed the drawing of the setup']);
    return;
  }

  for (const end = Date.now() + READ_MS; openSetup()?.state === 'loading' && Date.now() < end;) await wait(LOOK_MS);
  const hand = openSetup();
  if (hand?.state !== 'ready') { foundNothing(SETUP_SOURCE); answer(...reason(hand)); return; }

  const before = store().chartDrawings;
  if (before) rememberStep({ seriesKey: before.seriesKey, before: before.drawings });
  hand.draw();
  for (const end = Date.now() + DRAWN_MS; Date.now() < end;) {
    const now = store().chartDrawings;
    if (now !== before && now?.drawings.some((d) => d.source === SETUP_SOURCE)) {
      foundSomething(SETUP_SOURCE);
      answer(setupInWords(hand.setup), ['Read the record of the agent’s decision', `Drew the ${hand.setup.contract ? 'position on its contract' : 'position and the steps'}`], { draws: true });
      return;
    }
    await wait(LOOK_MS);
  }
  foundNothing(SETUP_SOURCE);
  answer('I found the agent’s trade, but it is not drawn: the candles on this chart do not reach the time of that trade, or have not loaded yet. Its steps are written under the chart.', ['The record is there, the candles are not']);
}

function reason(hand: SetupHand | null): [string, string[]] {
  if (!hand) return ['Open the agent’s trade first: Trade, then Positions, and press it. Then I draw its setup on that chart.', ['No Trade chart is open']];
  if (hand.state === 'none') return [hand.text, ['The server has no setup for this trade']];
  if (hand.state === 'failed') return ['The setup of this trade cannot be loaded right now, so I draw nothing. Ask me again in a moment.', ['The record of the trade did not load']];
  if (hand.state === 'loading') return ['The trade on this chart is still being read. Ask me again in a moment.', ['Waited for the trade']];
  return ['No agent holds a trade on this chart, so there is no setup to draw. I draw a Long or Short Position only for a trade an agent has already made.', ['Looked at the open trades']];
}

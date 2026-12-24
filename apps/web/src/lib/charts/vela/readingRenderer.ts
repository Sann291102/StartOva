import { NativeRenderer } from '@luxalgo/vela';

type Model = Parameters<NativeRenderer['mountIndicator']>[0];

/** One line of an indicator, with one value per bar. A bar without a value is null. */
export interface IndicatorLine { name: string; points: ReadonlyArray<{ time: number; value: number | null }> }
export interface IndicatorReading {
  id: string;
  title: string;
  /** Drawn over the candles, not in a pane of its own. */
  overlay: boolean;
  lines: IndicatorLine[];
}

/** What the chart says about one pane when it builds its price axis. */
export interface PaneScaleInfo { pane: { id: string }; height: number; priceToY(value: number): number }

/**
 * The chart's own renderer, which also lets Tara read what it paints.
 *
 * An indicator is calculated by the chart library. Calculating it a second time to talk
 * about it would give two numbers that can differ, so she reads the very values that are
 * on the screen. The library hands every indicator to its renderer through a public
 * method; this only keeps a note of what passes by.
 */
export class ReadingRenderer extends NativeRenderer {
  private readonly models = new Map<string, Model>();
  private readonly scales = new Map<string, PaneScaleInfo>();
  /** The panes from top to bottom; the chart tells it, because only it knows the order. */
  paneOrder: () => string[] = () => [];

  override mountIndicator(model: Model) {
    // The library updates this same object when a new price comes, so the note never gets old.
    this.models.set(model.id, model);
    return super.mountIndicator(model);
  }

  override removeIndicator(handle: Parameters<NativeRenderer['removeIndicator']>[0]) {
    this.models.delete(handle.id);
    super.removeIndicator(handle);
  }

  /** Given to the chart as its axis hook. It keeps the axis as it is and remembers the scale. */
  readonly noteScale = (info: PaneScaleInfo): null => {
    this.scales.set(info.pane.id, info);
    return null;
  };

  read(id: string): IndicatorReading | null {
    const model = this.models.get(id);
    if (!model) return null;
    const lines = model.series.flatMap((s): IndicatorLine[] => ('points' in s ? [{ name: s.title, points: s.points }] : []));
    return { id, title: model.shorttitle ?? model.title, overlay: model.overlay, lines };
  }

  /** The height on the screen of a value of this indicator, in its own pane. */
  yOf(id: string, value: number): number | null {
    const paneId = this.models.get(id)?.paneId;
    if (!paneId) return null;
    let top = 0;
    for (const pane of this.paneOrder()) {
      const scale = this.scales.get(pane);
      if (!scale) return null;
      if (pane === paneId) {
        const y = top + scale.priceToY(value);
        return Number.isFinite(y) ? y : null;
      }
      // The panes stand directly on each other.
      top += scale.height;
    }
    return null;
  }
}

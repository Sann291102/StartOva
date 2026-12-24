import { create } from 'zustand';

/**
 * What Tara's star is doing right now, for her panel. Never saved, and never the
 * drawing itself: that is in the workspace store, complete, before she starts.
 */
interface TaraMotion {
  playing: boolean;
  step: number;
  of: number;
  /** How the last one ended: by itself, or because the person took over. */
  ended: 'end' | 'person' | null;
  set: (next: Partial<Omit<TaraMotion, 'set'>>) => void;
}

export const useTaraMotion = create<TaraMotion>((set) => ({ playing: false, step: 0, of: 0, ended: null, set: (next) => set(next) }));

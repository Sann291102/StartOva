'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * The parts of a strategy a person puts together in the option chain, to see its
 * result at expiry. Nothing is ordered from it. It stays in this browser and is
 * emptied when somebody else signs in (`forgetPerson`).
 */
export interface BasketLeg {
  symbol: string;
  expiry: string;
  strike: number;
  type: 'CE' | 'PE';
  side: 'BUY' | 'SELL';
}
/** More parts than any taught structure has; the picture stays readable. */
export const MOST_LEGS = 6;

export const sameContract = (a: Omit<BasketLeg, 'side'>, b: Omit<BasketLeg, 'side'>) => a.symbol === b.symbol && a.expiry === b.expiry && a.strike === b.strike && a.type === b.type;

/** One underlying and expiry at a time: only those can be drawn in one picture. */
export function addLeg(legs: readonly BasketLeg[], leg: BasketLeg): BasketLeg[] {
  const together = legs.filter((l) => l.symbol === leg.symbol && l.expiry === leg.expiry);
  return together.some((l) => sameContract(l, leg)) || together.length >= MOST_LEGS ? together : [...together, leg];
}

interface StrategyBasket {
  legs: BasketLeg[];
  add: (leg: BasketLeg) => void;
  turn: (leg: BasketLeg) => void;
  remove: (leg: BasketLeg) => void;
  empty: () => void;
}

export const useStrategyBasket = create<StrategyBasket>()(
  persist(
    (set) => ({
      legs: [],
      add: (leg) => set((s) => ({ legs: addLeg(s.legs, leg) })),
      turn: (leg) => set((s) => ({ legs: s.legs.map((l) => (sameContract(l, leg) ? { ...l, side: l.side === 'BUY' ? 'SELL' : 'BUY' } : l)) })),
      remove: (leg) => set((s) => ({ legs: s.legs.filter((l) => !sameContract(l, leg)) })),
      empty: () => set({ legs: [] }),
    }),
    { name: 'startova-strategy-basket-v1', skipHydration: true, version: 1 },
  ),
);

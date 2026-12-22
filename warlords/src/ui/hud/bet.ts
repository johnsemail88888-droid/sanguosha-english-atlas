// 押宝: a fallen player's guess who wins. Kept on this device only, for this match (keyed by the
// match's view), and settled on the end screen. No DOM here (unit-tested).
import type { GameResult } from '../../core/types';

export type BetSide = 'lord' | 'rebel' | 'traitor';
export const BET_SIDES: readonly BetSide[] = ['lord', 'rebel', 'traitor'];

const bets = new WeakMap<object, BetSide>();

/** One guess per match: the first stands. */
export function placeBet(match: object, side: BetSide): BetSide {
  const had = bets.get(match);
  if (had) return had;
  bets.set(match, side);
  return side;
}

export function betOf(match: object | null | undefined): BetSide | null {
  return (match && bets.get(match)) || null;
}

export const BET_LABEL: Record<BetSide, readonly [zh: string, en: string]> = {
  lord: ['主公方', 'Lord side'],
  rebel: ['反贼', 'Rebels'],
  traitor: ['内奸', 'Traitor'],
};

/** The end screen's line about the guess. */
export function betResult(side: BetSide, winner: GameResult['winner']): { won: boolean; zh: string; en: string } {
  const [zh, en] = BET_LABEL[side];
  const won = side === winner;
  return won
    ? { won, zh: `押宝：你押${zh}赢，押中了！`, en: `Your bet: ${en}. Called it!` }
    : { won, zh: `押宝：你押${zh}赢，没押中`, en: `Your bet: ${en}. Not this time` };
}

import type { GameView } from '@townsquare/shared';

/** A game view before the game has started. */
export function gameView(overrides: Partial<GameView> = {}): GameView {
  return {
    phase: 'setup',
    nightNumber: 0,
    dayNumber: 0,
    nominations: [],
    block: null,
    voteThreshold: 0,
    info: [],
    ...overrides,
  };
}

import {
  hasSpecial,
  type GamePhase,
  type GameView,
  type NominationView,
  type ResolvedRole,
  type RoomState,
} from '@townsquare/shared';
import { roleIndex } from '../components/TownSquare.js';

export function phaseLabel(game: Pick<GameView, 'phase' | 'nightNumber' | 'dayNumber'>): string {
  switch (game.phase) {
    case 'setup':
      return 'Setup';
    case 'night':
      return `Night ${game.nightNumber}`;
    case 'day':
      return `Day ${game.dayNumber}`;
    case 'ended':
      return 'Game over';
  }
}

/** Phase label of a message sent in `phase` during night/day `round`. */
export function roundLabel(phase: GamePhase, round: number): string {
  return phaseLabel({ phase, nightNumber: round, dayNumber: round });
}

export function winnerLabel(winner: GameView['winner']): string {
  if (winner === 'good') return 'Good wins!';
  if (winner === 'evil') return 'Evil wins!';
  return 'The game has ended.';
}

/** Player name per seat ID. */
export function seatNames(state: RoomState): Map<string, string> {
  const names = new Map(state.participants.map((p) => [p.id, p.name]));
  return new Map(state.setup.seats.map((s) => [s.id, names.get(s.playerId) ?? 'Unknown']));
}

/** Characters on visible seats plus fabled/loric tokens (everything for the storyteller). */
export function rolesInPlay(state: RoomState): ResolvedRole[] {
  const roles = roleIndex(state.setup);
  const ids = new Set<string>(state.setup.tokens.map((t) => t.id));
  for (const seat of state.setup.seats) if (seat.roleId) ids.add(seat.roleId);
  return [...ids].flatMap((id) => roles.get(id) ?? []);
}

export function rolesWithSpecial(
  roles: readonly ResolvedRole[],
  type: string,
  name: string,
): ResolvedRole[] {
  return roles.filter((r) => hasSpecial(r, type, name));
}

/** The nomination that is pending or being voted on, if any. */
export function openNomination(game: GameView): NominationView | undefined {
  return game.nominations.find((n) => n.status !== 'closed');
}

/** The seat the clock hand points at during a vote. */
export function clockSeat(nomination: NominationView | undefined): string | undefined {
  if (nomination?.status !== 'voting') return undefined;
  return nomination.order[nomination.clockIndex];
}

import type { SeatView } from './rooms.js';
import {
  hasSpecial,
  type Alignment,
  type NightKind,
  type NightOrder,
  type NightOrderEntry,
  type Role,
} from './script/index.js';

export type GamePhase = 'setup' | 'night' | 'day' | 'ended';

export const INFO_TEXT_MAX_LENGTH = 500;
export const MAX_INFO_MESSAGES = 1000;
export const VOTE_SECONDS_MIN = 0.5;
export const VOTE_SECONDS_MAX = 10;
export const DEFAULT_VOTE_SECONDS = 2;

export type InfoKind = 'text' | 'role' | 'card' | 'grimoire';

/** Seats and tokens as the storyteller saw them when the grimoire was shown. */
export interface GrimoireSnapshot {
  seats: SeatView[];
  tokenIds: string[];
}

/** Private information from the storyteller to one player. */
export interface InfoMessage {
  id: string;
  /** Recipient player. */
  playerId: string;
  sentAt: number;
  phase: GamePhase;
  /** Night or day number at the time it was sent. */
  round: number;
  kind: InfoKind;
  /** Free text, or the title of a `card`. */
  text?: string;
  /** Character tokens shown (`role`, `card`). */
  roleIds?: string[];
  /** Alignment of the shown token (e.g. "you are evil"). */
  alignment?: Alignment;
  /** Players pointed at. */
  seatIds?: string[];
  grimoire?: GrimoireSnapshot;
}

export type NominationStatus = 'pending' | 'voting' | 'closed';

export interface NominationView {
  id: string;
  nominatorSeatId: string;
  nomineeSeatId: string;
  status: NominationStatus;
  /** Players only see their own hand (and the tally once closed). */
  hidden: boolean;
  /** Clock order: starts after the nominee and ends with them. */
  order: string[];
  /** Number of seats the clock hand has passed (their votes are locked). */
  clockIndex: number;
  secondsPerSeat: number;
  /** Raised hands by seat ID (hidden votes: only the viewer's own seat for players). */
  hands: Record<string, boolean>;
  /** Vote weight per seat if not 1 (`vote`/`multiplier`). */
  multipliers: Record<string, number>;
  /** Locked votes so far (absent for players while a hidden vote is running). */
  tally?: number;
  /** Votes needed to put the nominee on the block (fixed once the vote is closed). */
  votesNeeded: number;
}

export interface BlockView {
  /** `null` when tied: nobody is about to die. */
  seatId: string | null;
  votes: number;
}

export interface GameView {
  phase: GamePhase;
  /** Current (or last) night, starting at 1. */
  nightNumber: number;
  /** Current (or last) day, starting at 1. */
  dayNumber: number;
  /** Today's nominations, in order. */
  nominations: NominationView[];
  /** The player "on the block" today. */
  block: BlockView | null;
  /** Votes needed to put someone on the block (half the living players, rounded up). */
  voteThreshold: number;
  /** Votes the next vote needs to put someone on the block, given who is on it already. */
  votesNeeded: number;
  /** Today's execution: a seat, `null` for "nobody was executed", absent if undecided. */
  execution?: string | null;
  /** Only once the game has ended; `null` = no winner declared. */
  winner?: Alignment | null;
  /** Players: messages addressed to them. Storyteller: every message sent. */
  info: InfoMessage[];
  /** Players asking to speak (player IDs), in the order they raised their hand. */
  speakQueue: string[];
}

/** Votes needed to put a player on the block. */
export function voteThreshold(aliveCount: number): number {
  return Math.ceil(aliveCount / 2);
}

/**
 * Votes needed to put a player on the block: at least the threshold and more than the current
 * block (a tie leaves nobody on the block).
 */
export function votesToBlock(threshold: number, block: Pick<BlockView, 'votes'> | null): number {
  return block ? Math.max(threshold, block.votes + 1) : threshold;
}

/**
 * Seat IDs in clock order for a nomination: starting with the seat clockwise after the
 * nominee and ending with the nominee.
 */
export function clockOrder(seatIds: readonly string[], nomineeSeatId: string): string[] {
  const index = seatIds.indexOf(nomineeSeatId);
  if (index < 0) return [...seatIds];
  return [...seatIds.slice(index + 1), ...seatIds.slice(0, index + 1)];
}

/** Numeric `vote`/`multiplier` value of a character, if any. */
export function voteMultiplier(role: Pick<Role, 'special'>): number | undefined {
  const special = role.special?.find((s) => s.type === 'vote' && s.name === 'multiplier');
  if (!special) return undefined;
  const value = Number(special.value);
  return Number.isFinite(value) ? value : undefined;
}

export function hasHiddenVotes(role: Pick<Role, 'special'>): boolean {
  return hasSpecial(role, 'vote', 'hidden');
}

export function replacesCharacter(role: Pick<Role, 'special'>): boolean {
  return hasSpecial(role, 'reveal', 'replace-character');
}

export interface NightStep extends NightOrderEntry {
  /** Seats holding this character (empty for specials). */
  seatIds: string[];
  /** Every seat holding this character is dead. */
  dead: boolean;
}

/**
 * The night order filtered to what matters tonight: night-order specials (dusk, minion
 * info, …) and characters in play (on a seat, or a fabled/loric token).
 */
export function nightSteps(
  nightOrder: NightOrder,
  kind: NightKind,
  seats: readonly Pick<SeatView, 'id' | 'roleId' | 'alive'>[],
  tokenIds: readonly string[],
  options: { includeAll?: boolean } = {},
): NightStep[] {
  const steps: NightStep[] = [];
  for (const entry of nightOrder[kind]) {
    const holders = seats.filter((s) => s.roleId === entry.id);
    const inPlay = holders.length > 0 || tokenIds.includes(entry.id);
    if (entry.kind === 'role' && !inPlay && !options.includeAll) continue;
    steps.push({
      ...entry,
      seatIds: holders.map((s) => s.id),
      dead: holders.length > 0 && holders.every((s) => !s.alive),
    });
  }
  return steps;
}

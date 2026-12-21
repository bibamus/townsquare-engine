import { randomUUID } from 'node:crypto';
import {
  DEFAULT_VOTE_SECONDS,
  MAX_INFO_MESSAGES,
  clockOrder,
  effectiveAlignment,
  voteThreshold,
  votesToBlock,
  type Alignment,
  type BlockView,
  type GamePhase,
  type GameView,
  type InfoMessage,
  type NominationStatus,
  type NominationView,
  type SendInfoPayload,
} from '@townsquare/shared';
import { AppError } from '../errors.js';
import type { GameSetup } from './game-setup.js';

export interface Scheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realScheduler: Scheduler = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export interface GameFlowOptions {
  setup: GameSetup;
  /** Called after state changes that were not triggered by a client (the clock hand). */
  onChange?: () => void;
  /** Called after the phase changed (start, advance, end, reset). */
  onPhaseChange?: (phase: GamePhase) => void;
  scheduler?: Scheduler;
  now?: () => number;
}

/** Who performs a game action. */
export interface Actor {
  playerId: string;
  isStoryteller: boolean;
}

interface Nomination {
  id: string;
  nominatorSeatId: string;
  nomineeSeatId: string;
  status: NominationStatus;
  hidden: boolean;
  order: string[];
  clockIndex: number;
  secondsPerSeat: number;
  hands: Map<string, boolean>;
  multipliers: Map<string, number>;
  /** Set when the vote closes. */
  votesNeeded?: number;
}

/** Phases, nominations, voting and private information of a running game. */
export class GameFlow {
  private phase: GamePhase = 'setup';
  private nightNumber = 0;
  private dayNumber = 0;
  private nominations: Nomination[] = [];
  private block: BlockView | null = null;
  private execution: string | null | undefined;
  private winner: Alignment | null | undefined;
  private info: InfoMessage[] = [];
  /** Players asking to speak, in order. */
  private speakQueue: string[] = [];
  private timer: unknown;
  private readonly scheduler: Scheduler;
  private readonly now: () => number;

  constructor(private readonly options: GameFlowOptions) {
    this.scheduler = options.scheduler ?? realScheduler;
    this.now = options.now ?? Date.now;
  }

  private get setup(): GameSetup {
    return this.options.setup;
  }

  get currentPhase(): GamePhase {
    return this.phase;
  }

  /** Script, library and character draws may only change before the game starts. */
  requireSetupPhase(): void {
    if (this.phase !== 'setup') {
      throw new AppError('INVALID_PHASE', 'This is only possible before the game starts');
    }
  }

  // -------------------------------------------------------------------------
  // Phases
  // -------------------------------------------------------------------------

  start(): void {
    this.requireSetupPhase();
    this.setup.assertReadyToStart();
    this.phase = 'night';
    this.nightNumber = 1;
    this.dayNumber = 0;
    this.clearDay();
    this.options.onPhaseChange?.(this.phase);
  }

  /** Night → day → next night. */
  advance(): void {
    if (this.phase === 'night') {
      this.setup.applyDawnDeaths();
      this.phase = 'day';
      this.dayNumber = this.nightNumber;
    } else if (this.phase === 'day') {
      this.phase = 'night';
      this.nightNumber += 1;
    } else {
      throw new AppError('INVALID_PHASE', 'The game is not running');
    }
    this.clearDay();
    this.options.onPhaseChange?.(this.phase);
  }

  end(winner: Alignment | null): void {
    if (this.phase === 'setup' || this.phase === 'ended') {
      throw new AppError('INVALID_PHASE', 'The game is not running');
    }
    this.stopTimer();
    this.speakQueue = [];
    this.setup.clearDawnDeaths();
    this.phase = 'ended';
    this.winner = winner;
    this.options.onPhaseChange?.(this.phase);
  }

  /** Back to setup; the grimoire is cleared but script, seats and characters are kept. */
  reset(): void {
    this.stopTimer();
    this.phase = 'setup';
    this.nightNumber = 0;
    this.dayNumber = 0;
    this.clearDay();
    this.winner = undefined;
    this.info = [];
    this.setup.resetForNewGame();
    this.options.onPhaseChange?.(this.phase);
  }

  dispose(): void {
    this.stopTimer();
  }

  private clearDay(): void {
    this.stopTimer();
    this.speakQueue = [];
    this.nominations = [];
    this.block = null;
    this.execution = undefined;
  }

  private get round(): number {
    return this.phase === 'day' ? this.dayNumber : this.nightNumber;
  }

  /** Current night or day number (0 before the game starts). */
  get currentRound(): number {
    return this.round;
  }

  // -------------------------------------------------------------------------
  // Private information
  // -------------------------------------------------------------------------

  sendInfo(payload: SendInfoPayload): void {
    const text = payload.text?.trim() || undefined;
    const roleIds = (payload.roleIds ?? []).map((id) => {
      const role = this.setup.findRole(id);
      if (!role) throw new AppError('ROLE_NOT_FOUND', `"${id}" is not on the script or in play`);
      return role.id;
    });
    const seatIds = payload.seatIds ?? [];
    for (const seatId of seatIds) this.setup.getSeat(seatId);

    switch (payload.kind) {
      case 'text':
        if (!text) throw new AppError('VALIDATION_ERROR', 'Enter a message');
        break;
      case 'role':
        if (roleIds.length === 0) throw new AppError('VALIDATION_ERROR', 'Choose a character');
        break;
      case 'card':
        if (!text && roleIds.length === 0) {
          throw new AppError('VALIDATION_ERROR', 'A card needs a text or a character');
        }
        break;
      case 'grimoire':
        break;
    }

    const recipients = [...new Set(payload.playerIds)];
    for (const playerId of recipients) {
      if (!this.setup.seatOf(playerId)) {
        throw new AppError('PLAYER_NOT_FOUND', 'Information can only be sent to seated players');
      }
    }

    const grimoire =
      payload.kind === 'grimoire'
        ? {
            // Tonight's deaths stay secret until dawn, even in a shown grimoire.
            seats: this.setup.view('', true).seats.map((seat) => {
              const shown = { ...seat };
              delete shown.diesAtDawn;
              return shown;
            }),
            tokenIds: [...this.setup.tokensInPlay],
          }
        : undefined;

    for (const playerId of recipients) {
      this.addInfo({
        playerId,
        kind: payload.kind,
        ...(text && { text }),
        ...(roleIds.length > 0 && { roleIds }),
        ...(payload.alignment && { alignment: payload.alignment }),
        ...(seatIds.length > 0 && { seatIds }),
        ...(grimoire && { grimoire }),
      });
    }
  }

  /** Shows every seated player their current character. */
  distributeRoles(): void {
    for (const seat of this.setup.getSeats()) {
      if (!seat.roleId) continue;
      const role = this.setup.findRole(seat.roleId);
      const alignment = effectiveAlignment(role, seat.alignment);
      this.addInfo({
        playerId: seat.playerId,
        kind: 'role',
        text: 'You are',
        roleIds: [seat.roleId],
        ...(alignment && { alignment }),
      });
    }
  }

  private addInfo(message: Omit<InfoMessage, 'id' | 'sentAt' | 'phase' | 'round'>): void {
    this.info.push({
      id: randomUUID(),
      sentAt: this.now(),
      phase: this.phase,
      round: this.round,
      ...message,
    });
    if (this.info.length > MAX_INFO_MESSAGES)
      this.info.splice(0, this.info.length - MAX_INFO_MESSAGES);
  }

  // -------------------------------------------------------------------------
  // Nominations & voting
  // -------------------------------------------------------------------------

  nominate(actor: Actor, nominatorSeatId: string | undefined, nomineeSeatId: string): void {
    if (this.phase !== 'day')
      throw new AppError('INVALID_PHASE', 'Nominations happen during the day');
    if (this.execution !== undefined) {
      throw new AppError('NOT_ALLOWED', 'Today’s execution has already been decided');
    }
    if (this.nominations.some((n) => n.status !== 'closed')) {
      throw new AppError('NOT_ALLOWED', 'Finish the current nomination first');
    }

    let nominator;
    if (actor.isStoryteller) {
      if (!nominatorSeatId) throw new AppError('VALIDATION_ERROR', 'Choose who nominates');
      nominator = this.setup.getSeat(nominatorSeatId);
    } else {
      nominator = this.setup.seatOf(actor.playerId);
      if (!nominator) throw new AppError('FORBIDDEN', 'You do not have a seat');
      if (nominatorSeatId && nominatorSeatId !== nominator.id) {
        throw new AppError('FORBIDDEN', 'You can only nominate as yourself');
      }
    }
    const nominee = this.setup.getSeat(nomineeSeatId);

    // The storyteller may override the rules (e.g. for character abilities).
    if (!actor.isStoryteller) {
      if (!nominator.alive) throw new AppError('NOT_ALLOWED', 'Dead players cannot nominate');
      if (this.nominations.some((n) => n.nominatorSeatId === nominator.id)) {
        throw new AppError('NOT_ALLOWED', 'You have already nominated today');
      }
      if (this.nominations.some((n) => n.nomineeSeatId === nominee.id)) {
        throw new AppError('NOT_ALLOWED', 'This player has already been nominated today');
      }
    }

    // A hand raised to speak stays up as a vote for whoever may vote.
    const hands = new Map<string, boolean>();
    this.speakQueue = this.speakQueue.filter((playerId) => {
      const seat = this.setup.seatOf(playerId);
      if (!seat || (!seat.alive && seat.ghostVoteUsed)) return true;
      hands.set(seat.id, true);
      return false;
    });
    this.nominations.push({
      id: randomUUID(),
      nominatorSeatId: nominator.id,
      nomineeSeatId: nominee.id,
      status: 'pending',
      hidden: false,
      order: [],
      clockIndex: 0,
      secondsPerSeat: DEFAULT_VOTE_SECONDS,
      hands,
      multipliers: new Map(),
    });
  }

  cancelNomination(nominationId: string): void {
    const nomination = this.getNomination(nominationId);
    if (nomination.status === 'voting') this.stopTimer();
    this.nominations = this.nominations.filter((n) => n !== nomination);
  }

  startVote(nominationId: string, options: { hidden?: boolean; secondsPerSeat?: number }): void {
    const nomination = this.getNomination(nominationId);
    if (nomination.status !== 'pending') {
      throw new AppError('NOT_ALLOWED', 'This vote has already started');
    }
    this.setup.getSeat(nomination.nomineeSeatId);
    nomination.status = 'voting';
    nomination.hidden = options.hidden ?? false;
    nomination.secondsPerSeat = options.secondsPerSeat ?? DEFAULT_VOTE_SECONDS;
    nomination.order = clockOrder(
      this.setup.getSeats().map((s) => s.id),
      nomination.nomineeSeatId,
    );
    nomination.clockIndex = 0;
    this.schedule(nomination);
  }

  setMultiplier(nominationId: string, seatId: string, multiplier: number): void {
    const nomination = this.getNomination(nominationId);
    if (nomination.status === 'closed') throw new AppError('NOT_ALLOWED', 'This vote is over');
    this.setup.getSeat(seatId);
    if (multiplier === 1) nomination.multipliers.delete(seatId);
    else nomination.multipliers.set(seatId, multiplier);
  }

  /** Raise or lower a hand for the open nomination until the clock hand has passed. */
  setHand(actor: Actor, seatId: string | undefined, raised: boolean): void {
    const nomination = this.nominations.find((n) => n.status !== 'closed');
    if (!nomination) throw new AppError('NOT_ALLOWED', 'There is no open nomination');

    let seat;
    if (actor.isStoryteller) {
      if (!seatId) throw new AppError('VALIDATION_ERROR', 'Choose a seat');
      seat = this.setup.getSeat(seatId);
    } else {
      seat = this.setup.seatOf(actor.playerId);
      if (!seat) throw new AppError('FORBIDDEN', 'You do not have a seat');
      if (seatId && seatId !== seat.id) {
        throw new AppError('FORBIDDEN', 'You can only raise your own hand');
      }
    }

    if (nomination.status === 'voting') {
      const index = nomination.order.indexOf(seat.id);
      if (index >= 0 && index < nomination.clockIndex) {
        throw new AppError('NOT_ALLOWED', 'The clock hand has already passed this seat');
      }
    }
    if (raised && !seat.alive && seat.ghostVoteUsed) {
      throw new AppError('NOT_ALLOWED', 'This player has no ghost vote left');
    }
    nomination.hands.set(seat.id, raised);
  }

  execute(seatId: string | null): void {
    if (this.phase !== 'day')
      throw new AppError('INVALID_PHASE', 'Executions happen during the day');
    if (this.execution !== undefined) {
      throw new AppError('NOT_ALLOWED', 'Today’s execution has already been decided');
    }
    const open = this.nominations.find((n) => n.status !== 'closed');
    if (open?.status === 'voting') throw new AppError('NOT_ALLOWED', 'Wait for the vote to finish');
    if (open) throw new AppError('NOT_ALLOWED', 'Start or cancel the open nomination first');
    if (seatId !== null) this.setup.setAlive(seatId, false);
    this.execution = seatId;
  }

  private getNomination(id: string): Nomination {
    const nomination = this.nominations.find((n) => n.id === id);
    if (!nomination) throw new AppError('NOT_FOUND', 'Nomination not found');
    return nomination;
  }

  private schedule(nomination: Nomination): void {
    this.stopTimer();
    this.timer = this.scheduler.setTimeout(
      () => this.tick(nomination),
      nomination.secondsPerSeat * 1000,
    );
  }

  private stopTimer(): void {
    if (this.timer !== undefined) this.scheduler.clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** The clock hand moves on: the current seat's vote is locked. */
  private tick(nomination: Nomination): void {
    this.timer = undefined;
    if (nomination.status !== 'voting' || !this.nominations.includes(nomination)) return;
    const seatId = nomination.order[nomination.clockIndex];
    const seat = seatId ? this.setup.getSeats().find((s) => s.id === seatId) : undefined;
    if (seat && !seat.alive && nomination.hands.get(seat.id)) {
      if (seat.ghostVoteUsed) nomination.hands.set(seat.id, false);
      else this.setup.setGhostVote(seat.id, true);
    }
    nomination.clockIndex += 1;
    if (nomination.clockIndex >= nomination.order.length) this.closeVote(nomination);
    else this.schedule(nomination);
    this.options.onChange?.();
  }

  private closeVote(nomination: Nomination): void {
    nomination.status = 'closed';
    nomination.votesNeeded = this.votesNeeded();
    const votes = this.tally(nomination);
    if (votes < this.threshold()) return;
    if (!this.block || votes > this.block.votes) {
      this.block = { seatId: nomination.nomineeSeatId, votes };
    } else if (votes === this.block.votes) {
      this.block = { seatId: null, votes };
    }
  }

  private tally(nomination: Nomination): number {
    const existing = new Set(this.setup.getSeats().map((s) => s.id));
    return nomination.order
      .slice(0, nomination.clockIndex)
      .filter((id) => existing.has(id) && nomination.hands.get(id))
      .reduce((sum, id) => sum + (nomination.multipliers.get(id) ?? 1), 0);
  }

  private threshold(): number {
    return voteThreshold(this.setup.getSeats().filter((s) => s.alive).length);
  }

  private votesNeeded(): number {
    return votesToBlock(this.threshold(), this.block);
  }

  /** Mark a seat to die when the day begins; until then only the storyteller knows. */
  setPendingDeath(seatId: string, pending: boolean): void {
    if (this.phase !== 'night') {
      throw new AppError('INVALID_PHASE', 'Deaths at dawn are marked at night');
    }
    this.setup.setDiesAtDawn(seatId, pending);
  }

  // -------------------------------------------------------------------------
  // Asking to speak
  // -------------------------------------------------------------------------

  /** Players raise or lower their own hand; the storyteller may lower anyone's. */
  setSpeakHand(actor: Actor, playerId: string | undefined, raised: boolean): void {
    if (actor.isStoryteller) {
      if (raised) throw new AppError('FORBIDDEN', 'The storyteller does not raise a hand');
      if (!playerId) throw new AppError('VALIDATION_ERROR', 'Choose whose hand to lower');
    } else if (playerId && playerId !== actor.playerId) {
      throw new AppError('FORBIDDEN', 'You can only raise your own hand');
    }
    const target = playerId ?? actor.playerId;
    if (!raised) this.removeParticipant(target);
    else if (!this.speakQueue.includes(target)) this.speakQueue.push(target);
  }

  clearSpeakQueue(): void {
    this.speakQueue = [];
  }

  /** Forget a player who left the room. */
  removeParticipant(playerId: string): void {
    this.speakQueue = this.speakQueue.filter((id) => id !== playerId);
  }

  // -------------------------------------------------------------------------
  // View
  // -------------------------------------------------------------------------

  view(viewerId: string, isStoryteller: boolean): GameView {
    const ownSeatId = this.setup.seatOf(viewerId)?.id;
    const view: GameView = {
      phase: this.phase,
      nightNumber: this.nightNumber,
      dayNumber: this.dayNumber,
      nominations: this.nominations.map((n) => this.nominationView(n, isStoryteller, ownSeatId)),
      block: this.block ? { ...this.block } : null,
      voteThreshold: this.threshold(),
      votesNeeded: this.votesNeeded(),
      info: (isStoryteller ? this.info : this.info.filter((m) => m.playerId === viewerId)).map(
        (m) => ({ ...m }),
      ),
      speakQueue: [...this.speakQueue],
    };
    if (this.execution !== undefined) view.execution = this.execution;
    if (this.phase === 'ended') view.winner = this.winner ?? null;
    return view;
  }

  private nominationView(
    n: Nomination,
    isStoryteller: boolean,
    ownSeatId: string | undefined,
  ): NominationView {
    const secret = n.hidden && !isStoryteller;
    const hands: Record<string, boolean> = {};
    for (const [seatId, raised] of n.hands) {
      if (!secret || seatId === ownSeatId) hands[seatId] = raised;
    }
    const view: NominationView = {
      id: n.id,
      nominatorSeatId: n.nominatorSeatId,
      nomineeSeatId: n.nomineeSeatId,
      status: n.status,
      hidden: n.hidden,
      order: [...n.order],
      clockIndex: n.clockIndex,
      secondsPerSeat: n.secondsPerSeat,
      hands,
      multipliers: Object.fromEntries(n.multipliers),
      votesNeeded: n.votesNeeded ?? this.votesNeeded(),
    };
    if (!secret || n.status === 'closed') view.tally = this.tally(n);
    return view;
  }
}

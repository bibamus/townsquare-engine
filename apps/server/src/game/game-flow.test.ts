import { describe, expect, it } from 'vitest';
import { RoleCatalog, parseRoleLibrary, type SetupTable } from '@townsquare/shared';
import { AppError } from '../errors.js';
import { GameFlow, type Actor, type Scheduler } from './game-flow.js';
import { GameSetup } from './game-setup.js';

const library = parseRoleLibrary(
  {
    id: 'test',
    name: 'Test',
    roles: [
      { id: 't1', name: 'T1', team: 'townsfolk', ability: '' },
      { id: 't2', name: 'T2', team: 'townsfolk', ability: '' },
      {
        id: 'clone',
        name: 'Clone',
        team: 'townsfolk',
        ability: '',
        remindersGlobal: ['Is the Clone'],
        special: [{ type: 'reveal', name: 'replace-character' }],
      },
      { id: 'm1', name: 'M1', team: 'minion', ability: '' },
      { id: 'd1', name: 'D1', team: 'demon', ability: '' },
    ],
  },
  { id: 'test' },
);
if (!library.ok) throw new Error(library.errors.join());
const catalog = new RoleCatalog([{ tier: 'demo', library: library.value }]);
const table: SetupTable = { rows: [] };

/** A scheduler that only runs timers when told to. */
function manualScheduler() {
  let pending: { fn: () => void; ms: number } | undefined;
  const scheduler: Scheduler = {
    setTimeout: (fn, ms) => (pending = { fn, ms }),
    clearTimeout: (handle) => {
      if (handle === pending) pending = undefined;
    },
  };
  return {
    scheduler,
    get pendingMs() {
      return pending?.ms;
    },
    tick() {
      const current = pending;
      pending = undefined;
      current?.fn();
    },
  };
}

const ST: Actor = { playerId: 'st', isStoryteller: true };
const as = (playerId: string): Actor => ({ playerId, isStoryteller: false });

function create(players = 4) {
  const setup = new GameSetup({ catalog: () => catalog, setupTable: table });
  const clock = manualScheduler();
  let changes = 0;
  const game = new GameFlow({
    setup,
    scheduler: clock.scheduler,
    onChange: () => (changes += 1),
    now: () => 1000,
  });
  const ids = Array.from({ length: players }, (_, i) => `p${i}`);
  for (const id of ids) setup.addSeat(id);
  setup.loadScript(['t1', 't2', 'clone', 'm1', 'd1']);
  const seatIds = setup.view('st', true).seats.map((s) => s.id);
  const roles = ['t1', 't2', 'm1', 'd1', 'clone'];
  seatIds.forEach((seatId, i) => setup.assignRole(seatId, roles[i % roles.length]!));
  return { setup, game, clock, ids, seatIds, changes: () => changes };
}

function startedDay(players = 4) {
  const ctx = create(players);
  ctx.game.start();
  ctx.game.advance();
  return ctx;
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as AppError).code;
  }
  return undefined;
};

describe('GameFlow', () => {
  describe('phases', () => {
    it('cycles through night and day with counters', () => {
      const { game } = create();
      expect(game.view('st', true)).toMatchObject({ phase: 'setup', nightNumber: 0, dayNumber: 0 });
      expect(code(() => game.advance())).toBe('INVALID_PHASE');
      game.start();
      expect(game.view('st', true)).toMatchObject({ phase: 'night', nightNumber: 1, dayNumber: 0 });
      expect(code(() => game.start())).toBe('INVALID_PHASE');
      expect(code(() => game.requireSetupPhase())).toBe('INVALID_PHASE');
      game.advance();
      expect(game.view('st', true)).toMatchObject({ phase: 'day', nightNumber: 1, dayNumber: 1 });
      game.advance();
      expect(game.view('st', true)).toMatchObject({ phase: 'night', nightNumber: 2, dayNumber: 1 });
      game.end('good');
      expect(game.view('p0', false)).toMatchObject({ phase: 'ended', winner: 'good' });
      expect(code(() => game.end('evil'))).toBe('INVALID_PHASE');
    });

    it('refuses to start before every seat has a character', () => {
      const { game, setup, seatIds } = create();
      setup.assignRole(seatIds[0]!, null);
      expect(code(() => game.start())).toBe('SETUP_FAILED');
    });

    it('resets to setup and clears the grimoire but keeps characters', () => {
      const { game, setup, seatIds } = create();
      game.start();
      setup.setAlive(seatIds[0]!, false);
      game.distributeRoles();
      game.end(null);
      expect(game.view('st', true).winner).toBeNull();
      game.reset();
      const view = game.view('st', true);
      expect(view).toMatchObject({ phase: 'setup', nightNumber: 0, info: [] });
      expect(view.winner).toBeUndefined();
      expect(setup.view('st', true).seats[0]).toMatchObject({ alive: true, roleId: 't1' });
    });

    it('keeps night deaths secret until dawn', () => {
      const { game, setup, seatIds } = create();
      expect(code(() => game.setPendingDeath(seatIds[0]!, true))).toBe('INVALID_PHASE');
      game.start();
      game.setPendingDeath(seatIds[0]!, true);
      game.setPendingDeath(seatIds[1]!, true);
      game.setPendingDeath(seatIds[1]!, false);
      expect(setup.view('st', true).seats.map((s) => s.diesAtDawn)).toEqual([
        true,
        undefined,
        undefined,
        undefined,
      ]);
      expect(setup.view('p1', false).seats[0]).not.toHaveProperty('diesAtDawn');
      expect(setup.view('p1', false).seats[0]!.alive).toBe(true);

      game.sendInfo({ playerIds: ['p1'], kind: 'grimoire' });
      expect(game.view('p1', false).info[0]!.grimoire!.seats[0]).not.toHaveProperty('diesAtDawn');

      game.advance();
      expect(setup.view('p1', false).seats.map((s) => s.alive)).toEqual([false, true, true, true]);
      expect(setup.view('st', true).seats[0]).not.toHaveProperty('diesAtDawn');
      expect(code(() => game.setPendingDeath(seatIds[1]!, true))).toBe('INVALID_PHASE');

      game.advance();
      expect(code(() => game.setPendingDeath(seatIds[0]!, true))).toBe('NOT_ALLOWED');
      // Killing or reviving directly, or ending the game, drops the mark.
      game.setPendingDeath(seatIds[1]!, true);
      setup.setAlive(seatIds[1]!, false);
      setup.setAlive(seatIds[1]!, true);
      game.setPendingDeath(seatIds[2]!, true);
      game.end(null);
      expect(setup.view('p1', false, { reveal: true }).seats.map((s) => s.alive)).toEqual([
        false,
        true,
        true,
        true,
      ]);
      expect(setup.view('st', true).seats.some((s) => s.diesAtDawn)).toBe(false);
    });
  });

  describe('private information', () => {
    it('delivers messages only to their recipient', () => {
      const { game, seatIds } = create();
      game.start();
      game.sendInfo({ playerIds: ['p0'], kind: 'text', text: '  Hello  ' });
      game.sendInfo({ playerIds: ['p1'], kind: 'role', roleIds: ['m1'], seatIds: [seatIds[2]!] });
      expect(game.view('p0', false).info).toEqual([
        expect.objectContaining({
          playerId: 'p0',
          kind: 'text',
          text: 'Hello',
          phase: 'night',
          round: 1,
          sentAt: 1000,
        }),
      ]);
      expect(game.view('p1', false).info).toEqual([
        expect.objectContaining({ kind: 'role', roleIds: ['m1'], seatIds: [seatIds[2]] }),
      ]);
      expect(game.view('st', true).info).toHaveLength(2);
    });

    it('validates the message content and recipients', () => {
      const { game } = create();
      expect(code(() => game.sendInfo({ playerIds: ['p0'], kind: 'text', text: ' ' }))).toBe(
        'VALIDATION_ERROR',
      );
      expect(code(() => game.sendInfo({ playerIds: ['p0'], kind: 'role' }))).toBe(
        'VALIDATION_ERROR',
      );
      expect(code(() => game.sendInfo({ playerIds: ['p0'], kind: 'card' }))).toBe(
        'VALIDATION_ERROR',
      );
      expect(code(() => game.sendInfo({ playerIds: ['p0'], kind: 'role', roleIds: ['x'] }))).toBe(
        'ROLE_NOT_FOUND',
      );
      expect(
        code(() => game.sendInfo({ playerIds: ['p0'], kind: 'text', text: 'a', seatIds: ['x'] })),
      ).toBe('SEAT_NOT_FOUND');
      expect(code(() => game.sendInfo({ playerIds: ['st'], kind: 'text', text: 'a' }))).toBe(
        'PLAYER_NOT_FOUND',
      );
    });

    it('shares a snapshot of the whole grimoire', () => {
      const { game, setup, seatIds } = create();
      game.sendInfo({ playerIds: ['p0'], kind: 'grimoire' });
      setup.assignRole(seatIds[1]!, 't1');
      const [message] = game.view('p0', false).info;
      expect(message?.grimoire?.seats.map((s) => s.roleId)).toEqual(['t1', 't2', 'm1', 'd1']);
      expect(message?.grimoire?.seats[0]?.reminders).toEqual([]);
    });

    it('distributes every player their character', () => {
      const { game, setup, seatIds } = create();
      setup.setAlignment(seatIds[0]!, 'evil');
      game.distributeRoles();
      expect(game.view('p0', false).info).toEqual([
        expect.objectContaining({ kind: 'role', roleIds: ['t1'], alignment: 'evil' }),
      ]);
      expect(game.view('p3', false).info).toEqual([
        expect.objectContaining({ kind: 'role', roleIds: ['d1'], alignment: 'evil' }),
      ]);
      expect(game.view('p1', false).info[0]?.alignment).toBe('good');
    });
  });

  describe('nominations', () => {
    it('only happen during the day', () => {
      const { game, seatIds } = create();
      game.start();
      expect(code(() => game.nominate(as('p0'), undefined, seatIds[1]!))).toBe('INVALID_PHASE');
    });

    it('allow each player to nominate and be nominated once per day', () => {
      const { game, seatIds } = startedDay();
      const [a, b, c] = seatIds;
      game.nominate(as('p0'), undefined, b!);
      expect(code(() => game.nominate(as('p2'), undefined, c!))).toBe('NOT_ALLOWED');
      const first = game.view('st', true).nominations[0]!;
      expect(first).toMatchObject({ nominatorSeatId: a, nomineeSeatId: b, status: 'pending' });
      game.cancelNomination(first.id);

      game.nominate(as('p0'), undefined, b!);
      game.startVote(game.view('st', true).nominations[0]!.id, { secondsPerSeat: 1 });
      expect(code(() => game.nominate(as('p2'), undefined, c!))).toBe('NOT_ALLOWED');
    });

    it('enforces the daily limits after a vote', () => {
      const { game, clock, seatIds, setup } = startedDay();
      const [a, b, c, d] = seatIds;
      game.nominate(as('p0'), undefined, b!);
      game.startVote(game.view('st', true).nominations[0]!.id, {});
      for (let i = 0; i < 4; i++) clock.tick();
      expect(code(() => game.nominate(as('p0'), undefined, c!))).toBe('NOT_ALLOWED');
      expect(code(() => game.nominate(as('p2'), undefined, b!))).toBe('NOT_ALLOWED');
      expect(code(() => game.nominate(as('p2'), a!, c!))).toBe('FORBIDDEN');
      expect(code(() => game.nominate(as('st'), undefined, c!))).toBe('FORBIDDEN');
      setup.setAlive(d!, false);
      expect(code(() => game.nominate(as('p3'), undefined, c!))).toBe('NOT_ALLOWED');
      // The storyteller may override the rules but has to name the nominator.
      expect(code(() => game.nominate(ST, undefined, b!))).toBe('VALIDATION_ERROR');
      game.nominate(ST, a!, b!);
      expect(game.view('st', true).nominations).toHaveLength(2);
    });

    it('resets when the day ends', () => {
      const { game, seatIds } = startedDay();
      game.nominate(as('p0'), undefined, seatIds[1]!);
      game.advance();
      game.advance();
      expect(game.view('st', true).nominations).toEqual([]);
      game.nominate(as('p0'), undefined, seatIds[1]!);
    });
  });

  describe('voting', () => {
    it('moves the clock hand seat by seat and locks votes', () => {
      const { game, clock, seatIds, changes } = startedDay();
      const [a, b, c, d] = seatIds;
      game.nominate(as('p0'), undefined, b!);
      const id = game.view('st', true).nominations[0]!.id;
      game.setHand(as('p2'), undefined, true);
      game.startVote(id, { secondsPerSeat: 1.5 });
      expect(clock.pendingMs).toBe(1500);
      expect(game.view('p0', false).nominations[0]).toMatchObject({
        status: 'voting',
        order: [c, d, a, b],
        clockIndex: 0,
        hands: { [c!]: true },
        tally: 0,
      });

      clock.tick();
      expect(code(() => game.setHand(as('p2'), undefined, false))).toBe('NOT_ALLOWED');
      game.setHand(as('p0'), undefined, true);
      game.setHand(ST, d, true);
      game.setHand(ST, d, false);
      expect(game.view('p0', false).nominations[0]).toMatchObject({ clockIndex: 1, tally: 1 });
      clock.tick();
      clock.tick();
      expect(game.view('p0', false).nominations[0]?.tally).toBe(2);
      clock.tick();
      expect(clock.pendingMs).toBeUndefined();
      expect(changes()).toBe(4);
      expect(game.view('p0', false)).toMatchObject({
        nominations: [{ status: 'closed', tally: 2, votesNeeded: 2 }],
        voteThreshold: 2,
        votesNeeded: 3,
        block: { seatId: b, votes: 2 },
      });
      expect(code(() => game.setHand(as('p1'), undefined, true))).toBe('NOT_ALLOWED');
      expect(code(() => game.startVote(id, {}))).toBe('NOT_ALLOWED');
      game.nominate(as('p2'), undefined, a!);
      expect(game.view('p0', false).nominations.map((n) => n.votesNeeded)).toEqual([2, 3]);
    });

    it('lets dead players vote once with their ghost vote', () => {
      const { game, clock, seatIds, setup } = startedDay();
      const [a, b] = seatIds;
      setup.setAlive(a!, false);
      game.nominate(ST, b!, a!);
      game.setHand(as('p0'), undefined, true);
      game.startVote(game.view('st', true).nominations[0]!.id, {});
      for (let i = 0; i < 4; i++) clock.tick();
      expect(setup.getSeat(a!).ghostVoteUsed).toBe(true);
      expect(game.view('st', true).nominations[0]?.tally).toBe(1);

      game.nominate(as('p2'), undefined, seatIds[3]!);
      expect(code(() => game.setHand(as('p0'), undefined, true))).toBe('NOT_ALLOWED');
      setup.restoreGhostVotes();
      game.setHand(as('p0'), undefined, true);
    });

    it('does not consume a ghost vote for a lowered hand', () => {
      const { game, clock, seatIds, setup } = startedDay();
      const [a, b] = seatIds;
      setup.setAlive(a!, false);
      game.nominate(as('p1'), undefined, seatIds[2]!);
      game.setHand(as('p0'), undefined, true);
      game.setHand(as('p0'), undefined, false);
      game.startVote(game.view('st', true).nominations[0]!.id, {});
      for (let i = 0; i < 4; i++) clock.tick();
      expect(setup.getSeat(a!).ghostVoteUsed).toBe(false);
      expect(b).toBeDefined();
    });

    it('keeps hidden votes secret from players until the end', () => {
      const { game, clock, seatIds } = startedDay();
      game.nominate(as('p0'), undefined, seatIds[1]!);
      const id = game.view('st', true).nominations[0]!.id;
      game.startVote(id, { hidden: true });
      game.setHand(as('p0'), undefined, true);
      game.setHand(as('p2'), undefined, true);
      for (let i = 0; i < 3; i++) clock.tick();

      const player = game.view('p0', false).nominations[0]!;
      expect(player.hidden).toBe(true);
      expect(player.hands).toEqual({ [seatIds[0]!]: true });
      expect(player.tally).toBeUndefined();
      expect(game.view('st', true).nominations[0]).toMatchObject({ tally: 2 });
      expect(Object.keys(game.view('st', true).nominations[0]!.hands)).toHaveLength(2);

      clock.tick();
      expect(game.view('p1', false).nominations[0]).toMatchObject({ tally: 2, hands: {} });
    });

    it('weights votes with multipliers', () => {
      const { game, clock, seatIds } = startedDay();
      game.nominate(as('p0'), undefined, seatIds[1]!);
      const id = game.view('st', true).nominations[0]!.id;
      game.setMultiplier(id, seatIds[2]!, 3);
      game.setMultiplier(id, seatIds[3]!, 2);
      game.setMultiplier(id, seatIds[3]!, 1);
      expect(game.view('p0', false).nominations[0]?.multipliers).toEqual({ [seatIds[2]!]: 3 });
      game.setHand(as('p2'), undefined, true);
      game.setHand(as('p3'), undefined, true);
      game.startVote(id, {});
      for (let i = 0; i < 4; i++) clock.tick();
      expect(game.view('st', true).nominations[0]?.tally).toBe(4);
      expect(code(() => game.setMultiplier(id, seatIds[2]!, 2))).toBe('NOT_ALLOWED');
    });

    it('puts the highest vote on the block and frees it on a tie', () => {
      const { game, clock, seatIds, setup } = startedDay(5);
      const [a, b, c, d, e] = seatIds;
      const vote = (nominator: string, nominee: string, voters: string[]) => {
        game.nominate(ST, nominator, nominee);
        const nominations = game.view('st', true).nominations;
        for (const voter of voters) game.setHand(ST, voter, true);
        game.startVote(nominations[nominations.length - 1]!.id, {});
        for (let i = 0; i < 5; i++) clock.tick();
      };

      vote(a!, b!, [a!, c!]);
      expect(game.view('st', true).block).toBeNull();
      vote(b!, c!, [a!, b!, c!]);
      expect(game.view('st', true).block).toEqual({ seatId: c, votes: 3 });
      vote(c!, d!, [a!, b!, e!]);
      expect(game.view('st', true).block).toEqual({ seatId: null, votes: 3 });
      vote(d!, e!, [a!, b!, c!, d!]);
      expect(game.view('st', true).block).toEqual({ seatId: e, votes: 4 });

      game.execute(e!);
      expect(setup.getSeat(e!).alive).toBe(false);
      expect(game.view('p0', false).execution).toBe(e);
      expect(code(() => game.execute(null))).toBe('NOT_ALLOWED');
      expect(code(() => game.nominate(ST, a!, b!))).toBe('NOT_ALLOWED');
    });

    it('cannot execute while a vote is running', () => {
      const { game, seatIds } = startedDay();
      game.nominate(as('p0'), undefined, seatIds[1]!);
      game.startVote(game.view('st', true).nominations[0]!.id, {});
      expect(code(() => game.execute(seatIds[1]!))).toBe('NOT_ALLOWED');
      game.cancelNomination(game.view('st', true).nominations[0]!.id);
      game.execute(null);
      expect(game.view('st', true).execution).toBeNull();
    });

    it('cannot execute while a nomination is open', () => {
      const { game, seatIds } = startedDay();
      game.nominate(as('p0'), undefined, seatIds[1]!);
      expect(code(() => game.execute(seatIds[1]!))).toBe('NOT_ALLOWED');
      game.cancelNomination(game.view('st', true).nominations[0]!.id);
      game.execute(seatIds[1]!);
      expect(game.view('st', true).execution).toBe(seatIds[1]);
    });

    it('stops the clock when the vote is cancelled', () => {
      const { game, clock, seatIds } = startedDay();
      game.nominate(as('p0'), undefined, seatIds[1]!);
      game.startVote(game.view('st', true).nominations[0]!.id, {});
      expect(clock.pendingMs).toBe(2000);
      game.cancelNomination(game.view('st', true).nominations[0]!.id);
      expect(clock.pendingMs).toBeUndefined();
    });
  });

  describe('end of game', () => {
    it('reveals the grimoire with replaced characters', () => {
      const { game, setup, seatIds } = create(5);
      setup.addReminder(seatIds[1]!, 'clone', 'Is the Clone');
      game.start();
      expect(setup.view('p0', false).seats[1]?.roleId).toBeUndefined();
      game.end('evil');
      const seats = setup.view('p0', false, { reveal: true }).seats;
      expect(seats.map((s) => s.roleId)).toEqual(['t1', 't2', 'm1', 'd1', 'clone']);
      expect(seats[1]?.revealedRoleId).toBe('clone');
      expect(seats[0]?.revealedRoleId).toBeUndefined();
    });
  });

  describe('asking to speak', () => {
    it('queues raised hands in order; the storyteller can only lower them', () => {
      const { game } = create();
      game.setSpeakHand(as('p2'), undefined, true);
      game.setSpeakHand(as('p0'), undefined, true);
      game.setSpeakHand(as('p2'), undefined, true);
      expect(game.view('p1', false).speakQueue).toEqual(['p2', 'p0']);
      expect(code(() => game.setSpeakHand(as('p1'), 'p0', false))).toBe('FORBIDDEN');
      expect(code(() => game.setSpeakHand(ST, 'p0', true))).toBe('FORBIDDEN');
      expect(code(() => game.setSpeakHand(ST, undefined, false))).toBe('VALIDATION_ERROR');
      game.setSpeakHand(ST, 'p2', false);
      expect(game.view('st', true).speakQueue).toEqual(['p0']);
      game.removeParticipant('p0');
      expect(game.view('st', true).speakQueue).toEqual([]);
      game.setSpeakHand(as('p1'), undefined, true);
      game.clearSpeakQueue();
      expect(game.view('st', true).speakQueue).toEqual([]);
    });

    it('lowers every hand when the phase changes', () => {
      const { game } = create();
      game.setSpeakHand(as('p0'), undefined, true);
      game.start();
      expect(game.view('st', true).speakQueue).toEqual([]);
      game.setSpeakHand(as('p0'), undefined, true);
      game.advance();
      expect(game.view('st', true).speakQueue).toEqual([]);
      game.setSpeakHand(as('p0'), undefined, true);
      game.end(null);
      expect(game.view('st', true).speakQueue).toEqual([]);
    });

    it('turns raised hands into votes when a nomination opens, for those who can vote', () => {
      const { game, setup, seatIds } = startedDay();
      setup.setAlive(seatIds[2]!, false);
      setup.setAlive(seatIds[3]!, false);
      setup.setGhostVote(seatIds[3]!, true);
      for (const id of ['p0', 'p2', 'p3']) game.setSpeakHand(as(id), undefined, true);
      game.nominate(as('p1'), undefined, seatIds[0]!);
      const view = game.view('st', true);
      expect(view.nominations[0]!.hands).toEqual({ [seatIds[0]!]: true, [seatIds[2]!]: true });
      expect(view.speakQueue).toEqual(['p3']);
    });
  });
});

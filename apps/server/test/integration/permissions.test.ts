import { describe, expect, it } from 'vitest';
import type { ClientToServerEvents } from '@townsquare/shared';
import { demoScript } from './harness/fixtures.js';
import { createRoom, getRoom, joinRoom, session, startServer } from './harness/server.js';
import { Table } from './harness/table.js';
import { useServer } from './harness/use-server.js';

const ctx = useServer();
const NAMES = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin'];

async function dayOne() {
  const table = await Table.create(ctx.server, NAMES);
  await table.loadDemoScript();
  const roles = await table.assignTeams({ minion: ['Dave'], demon: ['Erin'] });
  await table.start();
  await table.advance();
  return { table, roles };
}

describe('permissions', () => {
  it('rejects storyteller actions from players', async () => {
    const { table } = await dayOne();
    const alice = table.player('Alice');
    const nominationId = await table.nominate('Bob', 'Carol');
    const seatId = table.seat('Carol');

    const attempts: [keyof ClientToServerEvents, unknown?][] = [
      ['game:start'],
      ['game:advance'],
      ['game:reset'],
      ['game:end', { winner: 'good' }],
      ['info:send', { playerIds: [alice.playerId], kind: 'text', text: 'Hi' }],
      ['info:distributeRoles'],
      ['nomination:cancel', { nominationId }],
      ['vote:start', { nominationId }],
      ['vote:setMultiplier', { nominationId, seatId, multiplier: 2 }],
      ['day:execute', { seatId }],
      ['speak:clear'],
      ['grimoire:setAlive', { seatId, alive: false }],
      ['grimoire:setStatus', { seatId, drunk: true }],
      ['grimoire:restoreGhostVotes'],
      ['setup:loadScript', { script: demoScript }],
      ['setup:assignRole', { seatId, roleId: null }],
      ['setup:randomize'],
      ['setup:setBag', { roleIds: [] }],
      ['setup:fillBag'],
      ['setup:dealBag'],
      ['setup:exportScript', {}],
      ['room:kick', { playerId: table.player('Bob').playerId }],
    ];
    for (const [event, payload] of attempts) {
      const args = payload === undefined ? [] : [payload];
      expect(await alice.emitRaw(event, ...args), event).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    }
    await table.sync();
    expect(table.st.state.game).toMatchObject({
      phase: 'day',
      nominations: [{ status: 'pending' }],
    });
  });

  it('reports voice chat as unavailable when the server runs without it', async () => {
    const table = await Table.create(ctx.server, NAMES);
    const alice = table.player('Alice');
    expect(alice.state.voice).toMatchObject({ available: false, joinedIds: [] });
    expect(await alice.fails('voice:join')).toBe('VOICE_UNAVAILABLE');
    expect(await alice.fails('voice:setPaused', { paused: true })).toBe('VOICE_UNAVAILABLE');
    // Channel bookkeeping still works (e.g. for a voice call outside the app).
    await table.st.ok('voice:talk', { playerIds: [alice.playerId] });
    await alice.waitFor((s) => s.voice.channels.some((c) => c.kind === 'storyteller'));
  });

  it('rejects malformed payloads', async () => {
    const { table } = await dayOne();
    const { st } = table;
    const id = await table.nominate('Alice', 'Bob');
    const invalid: [string, unknown][] = [
      ['vote:start', { nominationId: id, secondsPerSeat: 0.1 }],
      ['vote:start', { nominationId: id, secondsPerSeat: 60 }],
      ['info:send', { playerIds: [], kind: 'text', text: 'Hi' }],
      ['info:send', { playerIds: [table.player('Alice').playerId], kind: 'text', text: ' ' }],
      ['game:end', { winner: 'nobody' }],
      ['day:execute', {}],
      ['grimoire:setAlive', { seatId: table.seat('Bob') }],
    ];
    for (const [event, payload] of invalid) {
      expect(await st.emitRaw(event, payload), event).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR' },
      });
    }
    expect(
      await table.player('Alice').emitRaw('nomination:create', { nomineeSeatId: 42 }),
    ).toMatchObject({
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(await st.fails('grimoire:setAlive', { seatId: 'nope', alive: false })).toBe(
      'SEAT_NOT_FOUND',
    );
    expect(await st.fails('vote:start', { nominationId: 'nope' })).toBe('NOT_FOUND');
  });

  it('enforces the game phases', async () => {
    const table = await Table.create(ctx.server, NAMES);
    const { st } = table;
    expect(await st.fails('game:advance')).toBe('INVALID_PHASE');
    expect(await st.fails('game:end', { winner: 'good' })).toBe('INVALID_PHASE');
    await table.loadDemoScript();
    await table.assignTeams({ minion: ['Dave'], demon: ['Erin'] });
    await table.start();

    expect(await st.fails('game:start')).toBe('INVALID_PHASE');
    expect(await st.fails('setup:loadScript', { script: demoScript })).toBe('INVALID_PHASE');
    expect(await st.fails('setup:randomize')).toBe('INVALID_PHASE');
    expect(await st.fails('setup:setBag', { roleIds: [] })).toBe('INVALID_PHASE');
    expect(await st.fails('setup:dealBag')).toBe('INVALID_PHASE');
    const nominee = table.seat('Bob');
    expect(await table.player('Alice').fails('nomination:create', { nomineeSeatId: nominee })).toBe(
      'INVALID_PHASE',
    );
    expect(await st.fails('day:execute', { seatId: null })).toBe('INVALID_PHASE');
    expect(await table.player('Alice').fails('vote:setHand', { raised: true })).toBe('NOT_ALLOWED');
  });

  it('enforces the nomination and voting rules for players', async () => {
    const { table } = await dayOne();
    const { st } = table;
    const alice = table.player('Alice');
    const bob = table.player('Bob');

    expect(
      await alice.fails('nomination:create', {
        nominatorSeatId: table.seat('Bob'),
        nomineeSeatId: table.seat('Carol'),
      }),
    ).toBe('FORBIDDEN');
    const first = await table.nominate('Alice', 'Bob');
    // One nomination at a time.
    expect(await bob.fails('nomination:create', { nomineeSeatId: table.seat('Carol') })).toBe(
      'NOT_ALLOWED',
    );
    expect(await bob.fails('vote:setHand', { seatId: table.seat('Alice'), raised: true })).toBe(
      'FORBIDDEN',
    );

    // 10 s per seat, scaled down to 100 ms: the vote is still running when we try to execute.
    await st.ok('vote:start', { nominationId: first, secondsPerSeat: 10 });
    expect(await st.fails('vote:start', { nominationId: first })).toBe('NOT_ALLOWED');
    expect(await st.fails('day:execute', { seatId: table.seat('Bob') })).toBe('NOT_ALLOWED');
    await table.everyone((s) => s.game.nominations[0]?.status === 'closed', 'the vote to close');
    await table.sync();

    expect(await alice.fails('nomination:create', { nomineeSeatId: table.seat('Carol') })).toBe(
      'NOT_ALLOWED',
    );
    expect(await bob.fails('nomination:create', { nomineeSeatId: table.seat('Bob') })).toBe(
      'NOT_ALLOWED',
    );
    await table.kill('Carol');
    expect(
      await table.player('Carol').fails('nomination:create', { nomineeSeatId: table.seat('Dave') }),
    ).toBe('NOT_ALLOWED');
  });

  it('lets the storyteller override the rules', async () => {
    const { table } = await dayOne();
    const { st } = table;
    await table.kill('Carol');
    await st.ok('grimoire:setGhostVote', { seatId: table.seat('Carol'), used: true });

    // A dead player nominates through the storyteller, and is nominated twice.
    expect(await st.fails('nomination:create', { nomineeSeatId: table.seat('Dave') })).toBe(
      'VALIDATION_ERROR',
    );
    await st.ok('nomination:create', {
      nominatorSeatId: table.seat('Carol'),
      nomineeSeatId: table.seat('Dave'),
    });
    const id = st.state.game.nominations[0]!.id;
    await table.sync();

    await st.ok('vote:setHand', { seatId: table.seat('Alice'), raised: true });
    await st.ok('vote:setMultiplier', {
      nominationId: id,
      seatId: table.seat('Alice'),
      multiplier: 2,
    });
    expect(await table.player('Carol').fails('vote:setHand', { raised: true })).toBe('NOT_ALLOWED');
    await st.ok('grimoire:restoreGhostVotes');
    await table.player('Carol').ok('vote:setHand', { raised: true });
    const closed = await table.vote(id, ['Bob']);
    expect(closed).toMatchObject({ tally: 4, multipliers: { [table.seat('Alice')]: 2 } });
    expect(st.state.game.block).toEqual({ seatId: table.seat('Dave'), votes: 4 });

    await st.ok('nomination:create', {
      nominatorSeatId: table.seat('Carol'),
      nomineeSeatId: table.seat('Dave'),
    });
    await table.sync();
    await st.ok('nomination:cancel', { nominationId: st.state.game.nominations[1]!.id });
    await table.sync();
    expect(st.state.game.nominations).toHaveLength(1);
  });
});

describe('asking to speak', () => {
  it('queues raised hands for everyone to see; only the storyteller lowers others', async () => {
    const { table } = await dayOne();
    const { st } = table;
    const [alice, bob, carol] = ['Alice', 'Bob', 'Carol'].map((n) => table.player(n));
    await carol!.ok('speak:setHand', { raised: true });
    await alice!.ok('speak:setHand', { raised: true });
    await bob!.ok('speak:setHand', { raised: true });
    const queue = [carol!.playerId, alice!.playerId, bob!.playerId];
    await table.everyone((s) => s.game.speakQueue.length === 3, 'three raised hands');
    expect(st.state.game.speakQueue).toEqual(queue);

    expect(await bob!.fails('speak:setHand', { raised: false, playerId: carol!.playerId })).toBe(
      'FORBIDDEN',
    );
    expect(await st.fails('speak:setHand', { raised: true, playerId: carol!.playerId })).toBe(
      'FORBIDDEN',
    );
    await st.ok('speak:setHand', { raised: false, playerId: carol!.playerId });
    await st.ok('room:kick', { playerId: bob!.playerId });
    await table.sync();
    expect(st.state.game.speakQueue).toEqual([alice!.playerId]);

    // Alice's raised hand becomes her vote.
    await table.nominate('Dave', 'Erin');
    expect(st.state.game.speakQueue).toEqual([]);
    expect(st.state.game.nominations[0]!.hands).toEqual({ [table.seat('Alice')]: true });

    await carol!.ok('speak:setHand', { raised: true });
    await st.ok('speak:clear');
    await table.sync();
    expect(st.state.game.speakQueue).toEqual([]);
  });
});

describe('joining over HTTP', () => {
  it('rejects taken names, full rooms and unknown rooms', async () => {
    const server = await startServer({ maxPlayers: 2 });
    try {
      const st = session(await createRoom(server, 'Story'));
      session(await joinRoom(server, st.roomCode, 'Alice'));
      expect(await joinRoom(server, st.roomCode, ' alice ')).toMatchObject({
        status: 409,
        body: { error: { code: 'NAME_TAKEN' } },
      });
      session(await joinRoom(server, st.roomCode, 'Bob'));
      expect(await joinRoom(server, st.roomCode, 'Carol')).toMatchObject({
        status: 409,
        body: { error: { code: 'ROOM_FULL' } },
      });
      expect(await getRoom(server, st.roomCode)).toMatchObject({
        body: { playerCount: 2, maxPlayers: 2 },
      });
      expect(await joinRoom(server, 'ZZZZZZ', 'Dan')).toMatchObject({
        status: 404,
        body: { error: { code: 'ROOM_NOT_FOUND' } },
      });
      expect(await joinRoom(server, 'nope', 'Dan')).toMatchObject({
        status: 400,
        body: { error: { code: 'VALIDATION_ERROR' } },
      });
    } finally {
      await server.close();
    }
  });
});

import { describe, expect, it } from 'vitest';
import { effectiveAlignment, type RoomState } from '@townsquare/shared';
import { DEMO_EDITION_ID, rolesOfTeam } from './harness/fixtures.js';
import { getRoom } from './harness/server.js';
import { Table } from './harness/table.js';
import { useServer } from './harness/use-server.js';

const ctx = useServer();

const aliveNames = (table: Table) =>
  table.st.state.setup.seats.filter((s) => s.alive).map((s) => table.nameOfSeat(s.id));

describe('full game', () => {
  it('plays a five-player game that good wins', async () => {
    const names = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin'];
    const table = await Table.create(ctx.server, names);
    const { st } = table;

    // Lobby
    const summary = await getRoom(ctx.server, table.code);
    expect(summary).toEqual({
      status: 200,
      body: { code: table.code, playerCount: 5, maxPlayers: 20 },
    });
    expect(st.state.participants.map((p) => [p.name, p.role, p.connected])).toEqual([
      ['Story', 'storyteller', true],
      ...names.map((n) => [n, 'player', true]),
    ]);
    expect(st.state.setup.seats.map((s) => table.nameOfSeat(s.id))).toEqual(names);

    // Setup
    await table.loadDemoScript();
    await table.everyone((s) => s.setup.script?.meta.name === 'Lanternvale', 'the script');
    expect(await st.fails('game:start')).toBe('SETUP_FAILED');
    const roles = await table.assignTeams({ minion: ['Dave'], demon: ['Erin'] });
    expect(st.state.setup.storyteller?.assignmentWarnings).toEqual([]);
    const fabled = rolesOfTeam(st.state, 'fabled', { withSpecials: true })[0]!;
    await st.ok('setup:setTokens', { roleIds: [fabled.id] });
    await table.sync();
    for (const player of table.players) {
      expect(player.mySeat?.roleId).toBe(roles[player.name]);
      expect(player.state.setup.tokens.map((t) => t.id)).toEqual([fabled.id]);
    }

    // Night 1
    await table.start();
    await table.everyone((s) => s.game.phase === 'night' && s.game.nightNumber === 1, 'night 1');
    await st.ok('info:distributeRoles');
    const byId = new Map(st.state.setup.script!.roles.map((r) => [r.id, r]));
    for (const player of table.players) {
      const state = await player.waitFor((s) => s.game.info.length === 1, 'role info');
      const role = byId.get(roles[player.name]!);
      expect(state.game.info[0]).toMatchObject({
        playerId: player.playerId,
        kind: 'role',
        roleIds: [roles[player.name]],
        alignment: effectiveAlignment(role),
        phase: 'night',
        round: 1,
      });
    }
    expect(byId.get(roles.Dave!)?.team).toBe('minion');

    await st.ok('info:send', {
      playerIds: [table.player('Alice').playerId],
      kind: 'text',
      text: 'You learn something',
    });
    const alice = await table.player('Alice').waitFor((s) => s.game.info.length === 2, 'text info');
    expect(alice.game.info[1]).toMatchObject({ kind: 'text', text: 'You learn something' });
    await table.sync();
    expect(table.player('Bob').state.game.info).toHaveLength(1);

    // Day 1: the minion is executed.
    await table.advance();
    await table.everyone((s) => s.game.phase === 'day' && s.game.dayNumber === 1, 'day 1');
    expect(st.state.game.voteThreshold).toBe(3);
    const first = await table.nominate('Alice', 'Dave');
    const closed = await table.vote(first, ['Alice', 'Bob', 'Carol']);
    expect(closed).toMatchObject({ status: 'closed', tally: 3 });
    expect(st.state.game.block).toEqual({ seatId: table.seat('Dave'), votes: 3 });
    await table.execute('Dave');
    for (const state of await table.everyone((s) => s.game.execution !== undefined)) {
      expect(state.game.execution).toBe(table.seat('Dave'));
      expect(state.setup.seats.find((s) => s.id === table.seat('Dave'))?.alive).toBe(false);
    }
    expect(await st.fails('day:execute', { seatId: table.seat('Erin') })).toBe('NOT_ALLOWED');
    expect(
      await table.player('Bob').fails('nomination:create', { nomineeSeatId: table.seat('Erin') }),
    ).toBe('NOT_ALLOWED');

    // Night 2: the demon kills.
    await table.advance();
    expect(st.state.game).toMatchObject({
      phase: 'night',
      nightNumber: 2,
      nominations: [],
      block: null,
    });
    await table.kill('Carol');

    // Day 2: the demon is executed, helped by a ghost vote.
    await table.advance();
    expect(aliveNames(table)).toEqual(['Alice', 'Bob', 'Erin']);
    expect(st.state.game.voteThreshold).toBe(2);
    const second = await table.nominate('Bob', 'Erin');
    expect(await table.vote(second, ['Alice', 'Bob', 'Carol'])).toMatchObject({ tally: 3 });
    expect(st.state.setup.seats.find((s) => s.id === table.seat('Carol'))?.ghostVoteUsed).toBe(
      true,
    );
    await table.execute('Erin');

    // Good wins and the grimoire is revealed.
    await st.ok('game:end', { winner: 'good' });
    for (const state of await table.everyone((s) => s.game.phase === 'ended', 'the end')) {
      expect(state.game.winner).toBe('good');
      expect(state.setup.seats.map((s) => s.roleId)).toEqual(names.map((n) => roles[n]));
    }
    expect(await st.fails('game:end', { winner: 'evil' })).toBe('INVALID_PHASE');
  });

  it('plays a game with a traveller that evil wins, then resets', async () => {
    const names = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin', 'Frank'];
    const table = await Table.create(ctx.server, names);
    const { st } = table;

    await st.ok('setup:loadEdition', { editionId: DEMO_EDITION_ID });
    await table.sync();
    const roles = await table.assignTeams({
      minion: ['Dave'],
      demon: ['Erin'],
      traveller: ['Frank'],
    });
    expect(st.state.setup.distribution).toMatchObject({ townsfolk: 3, minion: 1, demon: 1 });
    expect(st.state.setup.storyteller?.assignmentWarnings).toEqual([]);
    // Travellers are public.
    for (const player of table.players) {
      const frank = player.state.setup.seats.find((s) => s.id === table.seat('Frank'));
      expect(frank?.roleId).toBe(roles.Frank);
    }

    await table.start();
    await table.advance();

    // Day 1: two nominations tie, so nobody is executed.
    expect(st.state.game.voteThreshold).toBe(3);
    const bob = await table.nominate('Alice', 'Bob');
    await table.vote(bob, ['Alice', 'Carol', 'Dave']);
    expect(st.state.game.block).toEqual({ seatId: table.seat('Bob'), votes: 3 });
    const erin = await table.nominate('Carol', 'Erin');
    await table.vote(erin, ['Carol', 'Dave', 'Frank']);
    expect(st.state.game.block).toEqual({ seatId: null, votes: 3 });
    await table.execute(null);
    expect(st.state.game.execution).toBeNull();
    expect(aliveNames(table)).toEqual(names);

    // Night 2 / day 2: Alice dies and spends her ghost vote.
    await table.advance();
    await table.kill('Alice');
    await table.advance();
    expect(st.state.game.voteThreshold).toBe(3);
    const bob2 = await table.nominate('Erin', 'Bob');
    expect(await table.vote(bob2, ['Erin', 'Dave', 'Frank', 'Alice'])).toMatchObject({ tally: 4 });
    await table.execute('Bob');

    // Night 3 / day 3: Alice has no ghost vote left, Carol uses hers.
    await table.advance();
    await table.kill('Carol');
    await table.advance();
    expect(aliveNames(table)).toEqual(['Dave', 'Erin', 'Frank']);
    expect(st.state.game.voteThreshold).toBe(2);
    const frank = await table.nominate('Dave', 'Frank');
    expect(await table.player('Alice').fails('vote:setHand', { raised: true })).toBe('NOT_ALLOWED');
    expect(await table.vote(frank, ['Dave', 'Erin', 'Carol'])).toMatchObject({ tally: 3 });
    await table.execute('Frank');
    expect(aliveNames(table)).toEqual(['Dave', 'Erin']);

    await st.ok('game:end', { winner: 'evil' });
    const ended = await table.everyone((s) => s.game.phase === 'ended');
    for (const state of ended) {
      expect(state.game.winner).toBe('evil');
      expect(state.setup.seats.map((s) => s.roleId)).toEqual(names.map((n) => roles[n]));
    }

    // A new game keeps the seats and characters but clears the grimoire.
    await st.ok('game:reset');
    await table.sync();
    const isFresh = (s: RoomState) =>
      s.game.phase === 'setup' &&
      s.game.info.length === 0 &&
      s.game.winner === undefined &&
      s.setup.seats.every((seat) => seat.alive && !seat.ghostVoteUsed);
    await table.everyone(isFresh, 'a fresh game');
    expect(st.state.setup.seats.map((s) => s.roleId)).toEqual(names.map((n) => roles[n]));
    for (const player of table.players) expect(player.mySeat?.roleId).toBe(roles[player.name]);
  });
});

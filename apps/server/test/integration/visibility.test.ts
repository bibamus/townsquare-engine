import { describe, expect, it } from 'vitest';
import { Table } from './harness/table.js';
import { useServer } from './harness/use-server.js';

const ctx = useServer();
const NAMES = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin'];

async function startedGame() {
  const table = await Table.create(ctx.server, NAMES);
  await table.loadDemoScript();
  const roles = await table.assignTeams({ minion: ['Dave'], demon: ['Erin'] });
  await table.start();
  return { table, roles };
}

describe('private information', () => {
  it('shows each player only their own character until the reveal', async () => {
    const { table, roles } = await startedGame();
    expect(table.st.state.setup.seats.map((s) => s.roleId)).toEqual(NAMES.map((n) => roles[n]));
    for (const player of table.players) {
      const visible = player.state.setup.seats.filter((s) => s.roleId !== undefined);
      expect(visible).toEqual([expect.objectContaining({ playerId: player.playerId })]);
    }

    await table.st.ok('game:end', { winner: null });
    for (const state of await table.everyone((s) => s.game.phase === 'ended')) {
      expect(state.game.winner).toBeNull();
      expect(state.setup.seats.map((s) => s.roleId)).toEqual(NAMES.map((n) => roles[n]));
    }
  });

  it('keeps grimoire markers and alignment overrides secret', async () => {
    const { table } = await startedGame();
    const { st } = table;
    const alice = table.seat('Alice');
    await st.ok('grimoire:setStatus', { seatId: alice, poisoned: true, drunk: true });
    await st.ok('grimoire:addReminder', { seatId: alice, roleId: null, text: 'Watch out' });
    await st.ok('grimoire:setAlignment', { seatId: table.seat('Bob'), alignment: 'evil' });
    const bob = table.player('Bob');
    await bob.waitFor(
      (s) => s.setup.seats.find((seat) => seat.playerId === bob.playerId)?.alignment === 'evil',
      'own alignment',
    );
    await table.sync();

    expect(st.state.setup.seats.find((s) => s.id === alice)).toMatchObject({
      poisoned: true,
      drunk: true,
      reminders: [{ roleId: null, text: 'Watch out' }],
    });
    expect(table.player('Alice').mySeat).toEqual({
      id: alice,
      playerId: table.player('Alice').playerId,
      roleId: expect.any(String),
      alive: true,
      ghostVoteUsed: false,
      reminders: [],
    });
    for (const player of table.players.filter((p) => p.name !== 'Bob')) {
      expect(
        player.state.setup.seats.find((s) => s.id === table.seat('Bob'))?.alignment,
      ).toBeUndefined();
    }
  });

  it('keeps player notes private to their author', async () => {
    const { table, roles } = await startedGame();
    const alice = table.player('Alice');
    const bob = table.seat('Bob');
    await alice.ok('notes:setRole', { seatId: bob, roleId: roles['Erin']! });
    const state = await alice.ok('notes:addReminder', { seatId: bob, roleId: null, text: 'Liar?' });
    expect(state.setup.seats.find((s) => s.id === bob)?.note).toEqual({
      roleId: roles['Erin'],
      reminders: [expect.objectContaining({ roleId: null, text: 'Liar?' })],
    });
    expect(await table.st.fails('notes:setRole', { seatId: bob, roleId: null })).toBe('FORBIDDEN');

    await table.kill('Carol');
    for (const client of table.all.filter((c) => c !== alice)) {
      expect(client.state.setup.seats.every((s) => s.note === undefined)).toBe(true);
    }
  });

  it('keeps night deaths secret until dawn', async () => {
    const { table } = await startedGame();
    const { st } = table;
    const bob = table.seat('Bob');
    let state = await st.ok('grimoire:setPendingDeath', { seatId: bob, pending: true });
    expect(state.setup.seats.find((s) => s.id === bob)).toMatchObject({
      alive: true,
      diesAtDawn: true,
    });
    await st.ok('info:send', { playerIds: [table.player('Alice').playerId], kind: 'grimoire' });
    await table.sync();
    // The invariants check that no player sees the mark, not even in the shown grimoire.
    for (const player of table.players) {
      expect(player.state.setup.seats.find((s) => s.id === bob)?.alive).toBe(true);
    }

    state = await table.advance();
    expect(state.setup.seats.find((s) => s.id === bob)?.alive).toBe(false);
    await table.everyone((s) => s.setup.seats.find((x) => x.id === bob)?.alive === false);
    expect(await st.fails('grimoire:setPendingDeath', { seatId: bob, pending: true })).toBe(
      'INVALID_PHASE',
    );
    expect(
      await table.player('Alice').fails('grimoire:setPendingDeath', { seatId: bob, pending: true }),
    ).toBe('FORBIDDEN');
  });

  it('delivers info messages and grimoire snapshots only to their recipients', async () => {
    const { table, roles } = await startedGame();
    const { st } = table;
    const alice = table.player('Alice');
    const carol = table.player('Carol');

    await st.ok('info:send', { playerIds: [alice.playerId], kind: 'grimoire' });
    await st.ok('info:send', {
      playerIds: [alice.playerId, carol.playerId],
      kind: 'card',
      text: 'This player is the demon',
      seatIds: [table.seat('Erin')],
    });
    await alice.waitFor((s) => s.game.info.length === 2, 'two messages');
    await carol.waitFor((s) => s.game.info.length === 1, 'one message');
    await table.sync();

    const snapshot = alice.state.game.info[0]?.grimoire;
    expect(snapshot?.seats.map((s) => s.roleId)).toEqual(NAMES.map((n) => roles[n]));
    expect(carol.state.game.info).toEqual([
      expect.objectContaining({
        kind: 'card',
        playerId: carol.playerId,
        seatIds: [table.seat('Erin')],
      }),
    ]);
    for (const name of ['Bob', 'Dave', 'Erin'])
      expect(table.player(name).state.game.info).toEqual([]);
    expect(st.state.game.info).toHaveLength(3);
  });

  it('hides other hands and the running tally of a hidden vote', async () => {
    const { table } = await startedGame();
    const { st } = table;
    await table.advance();
    const id = await table.nominate('Alice', 'Erin');
    for (const name of ['Alice', 'Bob', 'Carol']) {
      await table.player(name).ok('vote:setHand', { raised: true });
    }
    const dave = table.player('Dave');
    const seen = dave.history.length;
    await st.ok('vote:start', { nominationId: id, hidden: true, secondsPerSeat: 0.5 });

    const closed = await table.everyone((s) => s.game.nominations[0]?.status === 'closed');
    const running = dave.history
      .slice(seen)
      .flatMap((s) => s.game.nominations.filter((n) => n.status === 'voting'));
    expect(running.length).toBeGreaterThan(0);
    for (const nomination of running) {
      expect(nomination.hidden).toBe(true);
      expect(nomination.hands).toEqual({});
      expect(nomination.tally).toBeUndefined();
    }
    for (const [i, client] of table.all.entries()) {
      const nomination = closed[i]!.game.nominations[0]!;
      expect(nomination.tally).toBe(3);
      if (client === st) {
        expect(Object.keys(nomination.hands)).toHaveLength(3);
      } else {
        const own = client.mySeat!.id;
        expect(nomination.hands).toEqual(
          ['Alice', 'Bob', 'Carol'].includes(client.name) ? { [own]: true } : {},
        );
      }
    }
    await table.sync();
    expect(st.state.game.block).toEqual({ seatId: table.seat('Erin'), votes: 3 });
  });
});

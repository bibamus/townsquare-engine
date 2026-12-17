import { describe, expect, it } from 'vitest';
import { getRoom } from './harness/server.js';
import { Table } from './harness/table.js';
import { TestClient } from './harness/test-client.js';
import { useServer } from './harness/use-server.js';

const ctx = useServer();
const NAMES = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin'];

async function startedGame() {
  const table = await Table.create(ctx.server, NAMES);
  await table.loadDemoScript();
  const roles = await table.assignTeams({ minion: ['Dave'], demon: ['Erin'] });
  await table.start();
  await table.st.ok('info:distributeRoles');
  await table.sync();
  return { table, roles };
}

const isConnected =
  (table: Table, name: string) => (s: { participants: { id: string; connected: boolean }[] }) =>
    s.participants.find((p) => p.id === table.player(name).playerId)?.connected === true;

describe('reconnecting', () => {
  it('lets a player drop out during a vote and catch up afterwards', async () => {
    const { table, roles } = await startedGame();
    const { st } = table;
    await table.advance();
    const id = await table.nominate('Alice', 'Erin');
    for (const name of ['Alice', 'Bob', 'Carol']) {
      await table.player(name).ok('vote:setHand', { raised: true });
    }
    // 10 s per seat, scaled down to 100 ms: slow enough to disconnect mid-vote.
    await st.ok('vote:start', { nominationId: id, secondsPerSeat: 10 });
    const carol = table.player('Carol');
    carol.disconnect();

    await st.waitFor((s) => !isConnected(table, 'Carol')(s), 'Carol to disconnect');
    expect(st.state.game.nominations[0]?.status).toBe('voting');
    await st.waitFor((s) => s.game.nominations[0]?.status === 'closed', 'the vote to close');
    await table.sync();

    const state = await carol.reconnect();
    expect(state.game).toMatchObject({
      phase: 'day',
      dayNumber: 1,
      nominations: [{ id, status: 'closed', tally: 3 }],
      block: { seatId: table.seat('Erin'), votes: 3 },
    });
    expect(carol.mySeat?.roleId).toBe(roles.Carol);
    expect(state.game.info).toEqual([
      expect.objectContaining({ kind: 'role', roleIds: [roles.Carol] }),
    ]);
    await st.waitFor(isConnected(table, 'Carol'), 'Carol to reconnect');
    await table.sync();
  });

  it('lets the storyteller reconnect during the night and continue', async () => {
    const { table } = await startedGame();
    const { st } = table;
    st.disconnect();
    const storytellerOffline = (s: { participants: { role: string; connected: boolean }[] }) =>
      s.participants.find((p) => p.role === 'storyteller')?.connected === false;
    await table.everyone(storytellerOffline, 'the storyteller to disconnect');

    const state = await st.reconnect();
    expect(state.game.phase).toBe('night');
    expect(state.setup.storyteller).toBeDefined();
    expect(state.game.info).toHaveLength(NAMES.length);
    await table.advance();
    await table.everyone((s) => s.game.phase === 'day', 'day 1');
  });

  it('ends the older connection when the room is opened in another tab', async () => {
    const table = await Table.create(ctx.server, NAMES);
    const { st } = table;
    const alice = table.player('Alice');
    const firstGone = alice.once('disconnect');
    const secondTab = await TestClient.connect(ctx.server.url, 'Alice (tab 2)', alice.session);
    await firstGone;
    expect(alice.endedReasons).toEqual(['replaced']);
    expect(secondTab.endedReasons).toEqual([]);
    // Give the server time to process the disconnect; Alice stays online in the new tab.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(isConnected(table, 'Alice')(st.state)).toBe(true);

    secondTab.disconnect();
    await st.waitFor((s) => !isConnected(table, 'Alice')(s), 'Alice to go offline');
  });
});

describe('leaving', () => {
  it('ends the sessions of kicked and leaving players mid-game', async () => {
    const { table } = await startedGame();
    const { st } = table;
    const bob = table.player('Bob');
    const carol = table.player('Carol');

    const bobGone = bob.once('disconnect');
    await st.ok('room:kick', { playerId: bob.playerId });
    await bobGone;
    expect(bob.endedReasons).toEqual(['kicked']);

    const carolGone = carol.once('disconnect');
    await carol.ok('room:leave');
    await carolGone;
    expect(carol.endedReasons).toEqual(['left']);

    await st.waitFor((s) => s.setup.seats.length === 3, 'seats to be removed');
    await table.sync();
    expect(st.state.participants.map((p) => p.name)).toEqual(['Story', 'Alice', 'Dave', 'Erin']);
    await expect(bob.reconnect()).rejects.toThrow('INVALID_SESSION');
    await expect(carol.reconnect()).rejects.toThrow('INVALID_SESSION');
  });

  it('closes the room for everyone when the storyteller leaves', async () => {
    const { table } = await startedGame();
    const gone = table.players.map((p) => p.once('disconnect'));
    await table.st.ok('room:leave');
    await Promise.all(gone);
    for (const player of table.players) expect(player.endedReasons).toEqual(['room_closed']);
    expect((await getRoom(ctx.server, table.code)).status).toBe(404);
    await expect(table.player('Alice').reconnect()).rejects.toThrow('INVALID_SESSION');
  });
});

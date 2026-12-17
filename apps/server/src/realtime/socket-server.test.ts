import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connectClient, type Socket } from 'socket.io-client';
import type {
  AckResponse,
  ClientToServerEvents,
  RoomState,
  ServerToClientEvents,
  SessionInfo,
} from '@townsquare/shared';
import { buildApp } from '../app.js';

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let app: FastifyInstance;
let url: string;
const clients: ClientSocket[] = [];

beforeEach(async () => {
  app = await buildApp({ version: '0.0.0', webDistDir: undefined, maxPlayers: 20 });
  await app.listen({ host: '127.0.0.1', port: 0 });
  url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.disconnect();
  await app.close();
});

function connect(sessionToken: unknown): ClientSocket {
  const socket: ClientSocket = connectClient(url, {
    auth: { sessionToken },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  });
  clients.push(socket);
  return socket;
}

/** Resolves with the first `room:state` matching the predicate. */
function nextState(socket: ClientSocket, predicate: (s: RoomState) => boolean = () => true) {
  return new Promise<RoomState>((resolve) => {
    const listener = (state: RoomState) => {
      if (predicate(state)) {
        socket.off('room:state', listener);
        resolve(state);
      }
    };
    socket.on('room:state', listener);
  });
}

function once<T>(socket: ClientSocket, event: 'session:ended' | 'connect_error' | 'disconnect') {
  return new Promise<T>((resolve) => socket.once(event, ((arg: T) => resolve(arg)) as never));
}

const emitLeave = (socket: ClientSocket) =>
  new Promise<AckResponse>((resolve) => socket.emit('room:leave', resolve));
const emitKick = (socket: ClientSocket, playerId: string) =>
  new Promise<AckResponse>((resolve) => socket.emit('room:kick', { playerId }, resolve));

const connectedNames = (s: RoomState) =>
  s.participants.filter((p) => p.connected).map((p) => p.name);

async function createRoom(): Promise<SessionInfo> {
  return (
    await app.inject({ method: 'POST', url: '/api/rooms', payload: { name: 'Story' } })
  ).json();
}
async function joinRoom(code: string, name: string): Promise<SessionInfo> {
  return (
    await app.inject({ method: 'POST', url: `/api/rooms/${code}/join`, payload: { name } })
  ).json();
}

describe('socket server', () => {
  it('rejects connections without a valid session token', async () => {
    for (const token of [undefined, 'nope', 123]) {
      const err = await once<Error>(connect(token), 'connect_error');
      expect(err.message).toBe('INVALID_SESSION');
    }
  });

  it('broadcasts presence to everyone in the room', async () => {
    const st = await createRoom();
    const stSocket = connect(st.sessionToken);
    const first = await nextState(stSocket);
    expect(connectedNames(first)).toEqual(['Story']);

    const alice = await joinRoom(st.roomCode, 'Alice');
    const aliceSocket = connect(alice.sessionToken);
    const withAlice = await nextState(stSocket, (s) => connectedNames(s).includes('Alice'));
    expect(withAlice.participants.map((p) => [p.name, p.role])).toEqual([
      ['Story', 'storyteller'],
      ['Alice', 'player'],
    ]);

    aliceSocket.disconnect();
    const afterDisconnect = await nextState(stSocket, (s) => !connectedNames(s).includes('Alice'));
    // Alice keeps her seat while disconnected.
    expect(afterDisconnect.participants.map((p) => p.name)).toEqual(['Story', 'Alice']);
  });

  it('restores the session when reconnecting with the same token', async () => {
    const st = await createRoom();
    const alice = await joinRoom(st.roomCode, 'Alice');
    const stSocket = connect(st.sessionToken);
    await nextState(stSocket);

    connect(alice.sessionToken).disconnect();
    const reconnected = connect(alice.sessionToken);
    const state = await nextState(reconnected, (s) => connectedNames(s).includes('Alice'));
    expect(state.participants).toHaveLength(2);
  });

  it('ends the older connection when a player connects in another tab', async () => {
    const st = await createRoom();
    const stSocket = connect(st.sessionToken);
    await nextState(stSocket);
    const ended = once<{ reason: string }>(stSocket, 'session:ended');
    const tab2 = connect(st.sessionToken);
    const tab2State = nextState(tab2);
    expect(await ended).toEqual({ reason: 'replaced' });
    await tab2State;
    // Give the server time to process the disconnect.
    await new Promise((r) => setTimeout(r, 50));
    expect(stSocket.connected).toBe(false);
    expect(app.rooms.getState(st.roomCode, st.playerId).participants[0]?.connected).toBe(true);
  });

  it('lets a player leave and invalidates their token', async () => {
    const st = await createRoom();
    const alice = await joinRoom(st.roomCode, 'Alice');
    const stSocket = connect(st.sessionToken);
    const aliceSocket = connect(alice.sessionToken);
    await nextState(stSocket, (s) => connectedNames(s).length === 2);

    const ended = once<{ reason: string }>(aliceSocket, 'session:ended');
    const stUpdate = nextState(stSocket, (s) => s.participants.length === 1);
    expect(await emitLeave(aliceSocket)).toEqual({ ok: true });
    expect(await ended).toEqual({ reason: 'left' });
    await stUpdate;

    const err = await once<Error>(connect(alice.sessionToken), 'connect_error');
    expect(err.message).toBe('INVALID_SESSION');
  });

  it('closes the room for everyone when the storyteller leaves', async () => {
    const st = await createRoom();
    const alice = await joinRoom(st.roomCode, 'Alice');
    const stSocket = connect(st.sessionToken);
    const aliceSocket = connect(alice.sessionToken);
    await nextState(stSocket, (s) => connectedNames(s).length === 2);

    const aliceEnded = once<{ reason: string }>(aliceSocket, 'session:ended');
    expect(await emitLeave(stSocket)).toEqual({ ok: true });
    expect(await aliceEnded).toEqual({ reason: 'room_closed' });
    expect(app.rooms.roomCount).toBe(0);
  });

  it('lets only the storyteller kick players', async () => {
    const st = await createRoom();
    const alice = await joinRoom(st.roomCode, 'Alice');
    const bob = await joinRoom(st.roomCode, 'Bob');
    const stSocket = connect(st.sessionToken);
    const aliceSocket = connect(alice.sessionToken);
    const bobSocket = connect(bob.sessionToken);
    await nextState(stSocket, (s) => connectedNames(s).length === 3);

    const denied = await emitKick(aliceSocket, bob.playerId);
    expect(denied).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    const invalid = await new Promise<AckResponse>((resolve) =>
      aliceSocket.emit('room:kick', { nope: true } as never, resolve),
    );
    expect(invalid).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    const bobEnded = once<{ reason: string }>(bobSocket, 'session:ended');
    const bobDisconnected = once(bobSocket, 'disconnect');
    const update = nextState(aliceSocket, (s) => s.participants.length === 2);
    expect(await emitKick(stSocket, bob.playerId)).toEqual({ ok: true });
    expect(await bobEnded).toEqual({ reason: 'kicked' });
    await bobDisconnected;
    expect((await update).participants.map((p) => p.name)).toEqual(['Story', 'Alice']);
  });

  describe('game setup', () => {
    const emit = <T = undefined>(socket: ClientSocket, event: string, ...args: unknown[]) =>
      new Promise<AckResponse<T>>((resolve) =>
        (socket.emit as (...a: unknown[]) => void)(event, ...args, resolve),
      );

    async function seatedRoom(players: string[]) {
      const st = await createRoom();
      const sessions = [];
      for (const name of players) sessions.push(await joinRoom(st.roomCode, name));
      const stSocket = connect(st.sessionToken);
      const sockets = sessions.map((s) => connect(s.sessionToken));
      const state = await nextState(
        stSocket,
        (s) => connectedNames(s).length === players.length + 1,
      );
      return { st, stSocket, sessions, sockets, state };
    }

    it('lets only the storyteller change the setup', async () => {
      const { sockets } = await seatedRoom(['Alice']);
      const alice = sockets[0]!;
      for (const [event, payload] of [
        ['setup:loadEdition', { editionId: 'lanternvale' }],
        ['setup:setTokens', { roleIds: [] }],
        ['setup:exportScript', {}],
      ] as const) {
        expect(await emit(alice, event, payload)).toMatchObject({
          ok: false,
          error: { code: 'FORBIDDEN' },
        });
      }
      expect(await emit(alice, 'setup:randomize')).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    });

    it('never sends other players their characters', async () => {
      const names = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin'];
      const { stSocket, sessions, sockets } = await seatedRoom(names);

      const loaded = nextState(sockets[0]!, (s) => s.setup.script !== null);
      expect(await emit(stSocket, 'setup:loadEdition', { editionId: 'lanternvale' })).toEqual({
        ok: true,
      });
      const aliceState = await loaded;
      expect(aliceState.setup.script?.meta.name).toBe('Lanternvale (demo)');
      expect(aliceState.setup.storyteller).toBeUndefined();

      const stAssigned = nextState(stSocket, (s) => s.setup.seats.every((seat) => seat.roleId));
      const playerStates = sockets.map((socket) =>
        nextState(socket, (s) => s.setup.seats.some((seat) => seat.roleId)),
      );
      expect(await emit(stSocket, 'setup:fillBag')).toEqual({ ok: true });
      expect(await emit(stSocket, 'setup:dealBag')).toEqual({ ok: true });
      const st = await stAssigned;
      expect(st.setup.seats).toHaveLength(5);
      expect(st.setup.storyteller?.bag).toHaveLength(5);
      expect(st.setup.storyteller?.assignmentWarnings).toEqual([]);

      const states = await Promise.all(playerStates);
      states.forEach((state, i) => {
        expect(state.setup.storyteller).toBeUndefined();
        const visible = state.setup.seats.filter((seat) => seat.roleId);
        expect(visible).toHaveLength(1);
        expect(visible[0]?.playerId).toBe(sessions[i]!.playerId);
      });
    });

    it('broadcasts deaths but keeps grimoire markers secret', async () => {
      const { stSocket, sessions, sockets, state } = await seatedRoom(['Alice']);
      const alice = sockets[0]!;
      const seatId = state.setup.seats[0]!.id;
      expect(await emit(alice, 'grimoire:setAlive', { seatId, alive: false })).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });

      expect(await emit(stSocket, 'grimoire:setStatus', { seatId, poisoned: true })).toEqual({
        ok: true,
      });
      const dead = nextState(alice, (s) => s.setup.seats[0]?.alive === false);
      expect(await emit(stSocket, 'grimoire:setAlive', { seatId, alive: false })).toEqual({
        ok: true,
      });
      expect((await dead).setup.seats[0]).toEqual({
        id: seatId,
        playerId: sessions[0]!.playerId,
        alive: false,
        ghostVoteUsed: false,
        reminders: [],
      });
      expect(
        await emit(stSocket, 'grimoire:addReminder', { seatId, roleId: null, text: '' }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    });

    it('runs a game with private info and a live vote', async () => {
      const { stSocket, sessions, sockets, state } = await seatedRoom(['Alice', 'Bob']);
      const [alice, bob] = sockets as [ClientSocket, ClientSocket];
      const [a, b] = state.setup.seats.map((s) => s.id) as [string, string];
      const script = ['lanternbearer', 'nightmaw'];
      expect(await emit(stSocket, 'setup:loadScript', { script })).toEqual({ ok: true });
      expect(await emit(alice, 'game:start')).toMatchObject({ error: { code: 'FORBIDDEN' } });
      expect(await emit(stSocket, 'game:start')).toMatchObject({ error: { code: 'SETUP_FAILED' } });
      await emit(stSocket, 'setup:assignRole', { seatId: a, roleId: 'lanternbearer' });
      await emit(stSocket, 'setup:assignRole', { seatId: b, roleId: 'nightmaw' });
      expect(await emit(stSocket, 'game:start')).toEqual({ ok: true });
      expect(await emit(stSocket, 'setup:loadScript', { script })).toMatchObject({
        error: { code: 'INVALID_PHASE' },
      });

      const info = nextState(alice, (s) => s.game.info.length > 0);
      const bobState = nextState(bob, (s) => s.game.phase === 'night');
      expect(
        await emit(stSocket, 'info:send', {
          playerIds: [sessions[0]!.playerId],
          kind: 'text',
          text: 'Psst',
        }),
      ).toEqual({ ok: true });
      expect((await info).game.info).toMatchObject([{ text: 'Psst' }]);
      expect((await bobState).game.info).toEqual([]);

      expect(await emit(stSocket, 'game:advance')).toEqual({ ok: true });
      const nominated = nextState(stSocket, (s) => s.game.nominations.length === 1);
      expect(await emit(alice, 'nomination:create', { nomineeSeatId: b })).toEqual({ ok: true });
      const nominationId = (await nominated).game.nominations[0]!.id;
      expect(await emit(alice, 'vote:start', { nominationId })).toMatchObject({
        error: { code: 'FORBIDDEN' },
      });
      expect(await emit(alice, 'vote:setHand', { raised: true })).toEqual({ ok: true });
      expect(await emit(bob, 'vote:setHand', { seatId: a, raised: false })).toMatchObject({
        error: { code: 'FORBIDDEN' },
      });

      const closed = nextState(bob, (s) => s.game.nominations[0]?.status === 'closed');
      expect(await emit(stSocket, 'vote:start', { nominationId, secondsPerSeat: 0.5 })).toEqual({
        ok: true,
      });
      expect((await closed).game).toMatchObject({
        nominations: [{ tally: 1 }],
        block: { seatId: b, votes: 1 },
      });

      const ended = nextState(bob, (s) => s.game.phase === 'ended');
      expect(await emit(stSocket, 'game:end', { winner: 'good' })).toEqual({ ok: true });
      const final = await ended;
      expect(final.game.winner).toBe('good');
      expect(final.setup.seats.map((s) => s.roleId)).toEqual(['lanternbearer', 'nightmaw']);
    });

    it('exports the loaded script through the ack', async () => {
      const { stSocket } = await seatedRoom([]);
      const script = [{ id: '_meta', name: 'Mini' }, 'lanternbearer', 'nightmaw'];
      expect(await emit(stSocket, 'setup:loadScript', { script })).toEqual({ ok: true });
      expect(await emit(stSocket, 'setup:exportScript', {})).toEqual({ ok: true, data: script });
      expect(await emit(stSocket, 'setup:loadScript', { script: {} })).toMatchObject({
        ok: false,
        error: { code: 'INVALID_SCRIPT' },
      });
    });
  });
});

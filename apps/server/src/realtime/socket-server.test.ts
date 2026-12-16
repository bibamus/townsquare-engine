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

  it('keeps a player connected while any of their tabs is open', async () => {
    const st = await createRoom();
    const stSocket = connect(st.sessionToken);
    await nextState(stSocket);
    const tab2 = connect(st.sessionToken);
    await nextState(tab2);
    stSocket.disconnect();
    // Give the server time to process the disconnect.
    await new Promise((r) => setTimeout(r, 50));
    expect(app.rooms.getState(st.roomCode).participants[0]?.connected).toBe(true);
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
});

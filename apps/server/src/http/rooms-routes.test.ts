import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';

let app: FastifyInstance;

beforeEach(async () => {
  app = await buildApp({ version: '0.0.0', webDistDir: undefined, maxPlayers: 2 });
});
afterEach(async () => {
  await app.close();
});

const createRoom = (name: unknown) =>
  app.inject({ method: 'POST', url: '/api/rooms', payload: { name } });
const joinRoom = (code: string, name: unknown) =>
  app.inject({ method: 'POST', url: `/api/rooms/${code}/join`, payload: { name } });

describe('POST /api/rooms', () => {
  it('creates a room and returns a session', async () => {
    const res = await createRoom('  Story  ');
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toEqual({
      roomCode: expect.stringMatching(/^[A-Z2-9]{6}$/),
      playerId: expect.any(String),
      sessionToken: expect.any(String),
    });
    expect(app.rooms.getState(body.roomCode, body.playerId).participants[0]?.name).toBe('Story');
  });

  it.each([undefined, '', 42, 'x'.repeat(30)])('rejects invalid name %j', async (name) => {
    const res = await createRoom(name);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a missing body', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/rooms' });
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /api/rooms/:code', () => {
  it('returns a summary, case-insensitively', async () => {
    const { roomCode } = (await createRoom('Story')).json();
    const res = await app.inject({ method: 'GET', url: `/api/rooms/${roomCode.toLowerCase()}` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ code: roomCode, playerCount: 0, maxPlayers: 2 });
  });

  it('returns 404 for unknown rooms and 400 for malformed codes', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/rooms/ZZZZZZ' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/rooms/bad' })).statusCode).toBe(400);
  });
});

describe('POST /api/rooms/:code/join', () => {
  it('joins a room', async () => {
    const { roomCode } = (await createRoom('Story')).json();
    const res = await joinRoom(roomCode, 'Alice');
    expect(res.statusCode).toBe(201);
    expect(res.json().roomCode).toBe(roomCode);
  });

  it('maps domain errors to status codes', async () => {
    const { roomCode } = (await createRoom('Story')).json();
    expect((await joinRoom('ZZZZZZ', 'Alice')).statusCode).toBe(404);
    const taken = await joinRoom(roomCode, 'STORY');
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error.code).toBe('NAME_TAKEN');
    await joinRoom(roomCode, 'Alice');
    await joinRoom(roomCode, 'Bob');
    const full = await joinRoom(roomCode, 'Carol');
    expect(full.statusCode).toBe(409);
    expect(full.json().error.code).toBe('ROOM_FULL');
  });
});

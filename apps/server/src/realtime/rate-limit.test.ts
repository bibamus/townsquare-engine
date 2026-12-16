import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connectClient, type Socket } from 'socket.io-client';
import type {
  AckResponse,
  ClientToServerEvents,
  ServerToClientEvents,
  SessionInfo,
} from '@townsquare/shared';
import { buildApp, type AppConfig } from '../app.js';
import { TokenBucket, socketRateLimiter } from './rate-limit.js';

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

describe('TokenBucket', () => {
  it('allows bursts and refills over time', () => {
    let now = 0;
    const bucket = new TokenBucket({ burst: 2, perSecond: 1 }, () => now);
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
    now = 500;
    expect(bucket.take()).toBe(false);
    now = 1000;
    expect(bucket.take()).toBe(true);
    now = 60_000;
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
  });
});

describe('socketRateLimiter', () => {
  it('drops events over the limit and answers their ack', () => {
    const limiter = socketRateLimiter(
      { events: { burst: 3, perSecond: 1 }, messages: { burst: 1, perSecond: 1 } },
      () => 0,
    );
    const passed: string[] = [];
    const acks: AckResponse[] = [];
    const send = (event: string) =>
      limiter([event, {}, (r: AckResponse) => acks.push(r)], () => passed.push(event));
    send('chat:send');
    send('chat:send');
    send('setup:x');
    send('setup:y');
    expect(passed).toEqual(['chat:send', 'setup:x']);
    expect(acks.map((a) => !a.ok && a.error.code)).toEqual(['RATE_LIMITED', 'RATE_LIMITED']);
  });
});

describe('socket hardening', () => {
  let app: FastifyInstance;
  let url: string;
  const clients: ClientSocket[] = [];

  async function start(config: Partial<AppConfig>) {
    app = await buildApp({ version: '0.0.0', webDistDir: undefined, maxPlayers: 20, ...config });
    await app.listen({ host: '127.0.0.1', port: 0 });
    url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  }

  afterEach(async () => {
    for (const c of clients.splice(0)) c.disconnect();
    await app?.close();
  });

  function connect(sessionToken: string, origin?: string): ClientSocket {
    const socket: ClientSocket = connectClient(url, {
      auth: { sessionToken },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      extraHeaders: origin ? { origin } : undefined,
    });
    clients.push(socket);
    return socket;
  }

  const createRoom = async (): Promise<SessionInfo> =>
    (await app.inject({ method: 'POST', url: '/api/rooms', payload: { name: 'Story' } })).json();

  const connected = (socket: ClientSocket) =>
    new Promise<boolean>((resolve) => {
      socket.once('connect', () => resolve(true));
      socket.once('connect_error', () => resolve(false));
    });

  it('only accepts browsers from PUBLIC_URL', async () => {
    await start({ publicUrl: 'https://town.example.org' });
    const st = await createRoom();
    expect(await connected(connect(st.sessionToken, 'https://evil.example'))).toBe(false);
    expect(await connected(connect(st.sessionToken, 'https://town.example.org'))).toBe(true);
    expect(await connected(connect(st.sessionToken))).toBe(true);
  });

  it('rate limits chat messages', async () => {
    await start({
      rateLimit: {
        apiPerMinute: 100,
        createRoomPerMinute: 100,
        joinRoomPerMinute: 100,
        socket: { events: { burst: 100, perSecond: 1 }, messages: { burst: 2, perSecond: 0.001 } },
      },
    });
    const socket = connect((await createRoom()).sessionToken);
    await connected(socket);
    const send = () =>
      new Promise<AckResponse>((resolve) => socket.emit('chat:send', { text: 'hi' }, resolve));
    const results = [await send(), await send(), await send()];
    expect(results.map((r) => r.ok || r.error.code)).toEqual([true, true, 'RATE_LIMITED']);
  });

  it('ends sessions of expired rooms', async () => {
    await start({ rooms: { idleTimeoutMs: 60_000, maxAgeMs: 1, maxRooms: 10 } });
    const st = await createRoom();
    const socket = connect(st.sessionToken);
    await connected(socket);
    const ended = new Promise<{ reason: string }>((resolve) =>
      socket.once('session:ended', resolve),
    );
    expect(app.rooms.expireRooms().map((r) => r.code)).toEqual([st.roomCode]);
    expect((await ended).reason).toBe('expired');
    expect(app.rooms.roomCount).toBe(0);
  });
});

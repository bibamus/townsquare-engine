import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type { ApiErrorResponse, RoomSummary, SessionInfo } from '@townsquare/shared';
import { buildApp } from '../../../src/app.js';
import type { Scheduler } from '../../../src/game/game-flow.js';

export interface TestServer {
  app: FastifyInstance;
  url: string;
  close(): Promise<void>;
}

export interface StartServerOptions {
  maxPlayers?: number;
  /**
   * Factor applied to every clock hand delay. The default makes a 0.5 s/seat vote take
   * 5 ms per seat, so votes stay asynchronous but finish quickly.
   */
  timeScale?: number;
  /** Start the mediasoup voice server (on random local ports). */
  voice?: boolean;
  /** With `voice`: also allow camera video. */
  video?: boolean;
}

/** Starts the real HTTP + Socket.IO server on an ephemeral port. */
export async function startServer(options: StartServerOptions = {}): Promise<TestServer> {
  const timeScale = options.timeScale ?? 0.01;
  const scheduler: Scheduler = {
    setTimeout: (fn, ms) => setTimeout(fn, ms * timeScale),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  const app = await buildApp(
    {
      version: 'test',
      webDistDir: undefined,
      maxPlayers: options.maxPlayers ?? 20,
      voice: options.voice
        ? {
            listenIp: '127.0.0.1',
            announcedAddress: undefined,
            port: 0,
            turn: { urls: ['turn:127.0.0.1:3478'], secret: 'test-secret', ttlSeconds: 600 },
            video: options.video ? { maxBitrate: 900_000 } : undefined,
          }
        : undefined,
    },
    { scheduler },
  );
  await app.listen({ host: '127.0.0.1', port: 0 });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  return { app, url, close: () => app.close() };
}

export interface HttpResult<T> {
  status: number;
  body: T;
}

async function request<T>(
  url: string,
  method: 'GET' | 'POST',
  body?: unknown,
): Promise<HttpResult<T | ApiErrorResponse>> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as T | ApiErrorResponse };
}

export const createRoom = (server: TestServer, name: string) =>
  request<SessionInfo>(`${server.url}/api/rooms`, 'POST', { name });

export const joinRoom = (server: TestServer, code: string, name: string) =>
  request<SessionInfo>(`${server.url}/api/rooms/${code}/join`, 'POST', { name });

export const getRoom = (server: TestServer, code: string) =>
  request<RoomSummary>(`${server.url}/api/rooms/${code}`, 'GET');

/** Unwraps a successful create/join response. */
export function session(result: HttpResult<SessionInfo | ApiErrorResponse>): SessionInfo {
  if (result.status !== 201 || 'error' in result.body) {
    throw new Error(`Expected a session, got ${result.status}: ${JSON.stringify(result.body)}`);
  }
  return result.body;
}

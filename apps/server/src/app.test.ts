import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { buildApp, resolveAnnouncedAddress } from './app.js';
import { DEFAULT_CONFIG_DIR, loadConfig } from './config.js';
import { DEFAULT_SOCKET_RATE_LIMITS } from './realtime/rate-limit.js';

const baseConfig = { version: '0.0.0', webDistDir: undefined, maxPlayers: 20 };

describe('resolveAnnouncedAddress', () => {
  const log = { info: () => {}, warn: () => {} };

  it('keeps IP addresses', async () => {
    const resolveHost = vi.fn();
    expect(await resolveAnnouncedAddress('203.0.113.5', log, resolveHost)).toBe('203.0.113.5');
    expect(await resolveAnnouncedAddress('2001:db8::1', log, resolveHost)).toBe('2001:db8::1');
    expect(resolveHost).not.toHaveBeenCalled();
  });

  it('resolves hostnames, preferring IPv4', async () => {
    const resolveHost = async (_host: string, family: 4 | 6) =>
      family === 4 ? '203.0.113.5' : '2001:db8::1';
    expect(await resolveAnnouncedAddress('town.example.org', log, resolveHost)).toBe('203.0.113.5');
  });

  it('falls back to IPv6, then to the hostname with a warning', async () => {
    const v6Only = async (_host: string, family: 4 | 6) => {
      if (family === 4) throw new Error('ENOTFOUND');
      return '2001:db8::1';
    };
    expect(await resolveAnnouncedAddress('town.example.org', log, v6Only)).toBe('2001:db8::1');

    const warn = vi.fn();
    const fail = async () => {
      throw new Error('ENOTFOUND');
    };
    expect(await resolveAnnouncedAddress('town.example.org', { ...log, warn }, fail)).toBe(
      'town.example.org',
    );
    expect(warn).toHaveBeenCalled();
  });
});

describe('GET /api/health', () => {
  it('returns ok with name and version', async () => {
    const app = await buildApp({ ...baseConfig, version: '1.2.3' });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', name: 'Townsquare Engine', version: '1.2.3' });
    await app.close();
  });

  it('returns JSON 404 for unknown routes', async () => {
    const app = await buildApp(baseConfig);
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Not Found' } });
    await app.close();
  });
});

describe('GET /api/roles', () => {
  it('returns the merged role catalog', async () => {
    const app = await buildApp(baseConfig);
    const res = await app.inject({ method: 'GET', url: '/api/roles' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.libraries[0]).toMatchObject({ id: 'demo', source: 'demo' });
    expect(body.roles.length).toBeGreaterThan(0);
    expect(body.roles[0]).toMatchObject({ source: 'demo', libraryId: 'demo' });
    expect(body.editions[0]).toMatchObject({ id: 'lanternvale', libraryId: 'demo' });
    await app.close();
  });
});

describe('static web client', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tse-web-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>spa</title>');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('serves index.html for unknown client routes', async () => {
    const app = await buildApp({ ...baseConfig, webDistDir: dir });
    const res = await app.inject({ method: 'GET', url: '/room/ABCD' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>spa</title>');
    await app.close();
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const app = await buildApp({ ...baseConfig, webDistDir: dir });
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});

describe('loadConfig', () => {
  it('uses defaults', () => {
    expect(loadConfig({})).toEqual({
      host: '0.0.0.0',
      port: 3000,
      version: '0.0.0',
      publicUrl: undefined,
      trustProxy: false,
      webDistDir: undefined,
      maxPlayers: 20,
      rooms: { idleTimeoutMs: 3_600_000, maxAgeMs: 86_400_000, maxRooms: 500 },
      rateLimit: {
        apiPerMinute: 300,
        createRoomPerMinute: 10,
        joinRoomPerMinute: 60,
        socket: DEFAULT_SOCKET_RATE_LIMITS,
      },
      configDir: DEFAULT_CONFIG_DIR,
      roleLibraryDir: undefined,
      roleLibraryUrls: [],
      roleLibraryWatch: false,
      voice: {
        listenIp: '0.0.0.0',
        announcedAddress: undefined,
        port: 40000,
        turn: { urls: [], secret: undefined, ttlSeconds: 43200 },
        video: { maxBitrate: 900_000 },
      },
    });
  });

  it('reads voice settings', () => {
    expect(loadConfig({ VOICE_ENABLED: 'false' }).voice).toBeUndefined();
    expect(
      loadConfig({
        RTC_LISTEN_IP: '10.0.0.2',
        RTC_ANNOUNCED_ADDRESS: 'voice.example.org',
        RTC_PORT: '41000',
        TURN_URLS: 'turn:turn.example.org:3478?transport=udp, turns:turn.example.org:5349',
        TURN_SECRET: 'secret',
        TURN_TTL: '600',
        VIDEO_MAX_BITRATE: '1500',
      }).voice,
    ).toEqual({
      listenIp: '10.0.0.2',
      announcedAddress: 'voice.example.org',
      port: 41000,
      turn: {
        urls: ['turn:turn.example.org:3478?transport=udp', 'turns:turn.example.org:5349'],
        secret: 'secret',
        ttlSeconds: 600,
      },
      video: { maxBitrate: 1_500_000 },
    });
    expect(loadConfig({ VIDEO_ENABLED: 'false' }).voice?.video).toBeUndefined();
    expect(() => loadConfig({ VIDEO_MAX_BITRATE: '0' })).toThrow(/Invalid VIDEO_MAX_BITRATE/);
    expect(() => loadConfig({ TURN_URLS: 'https://x' })).toThrow(/Invalid TURN_URLS/);
    expect(() => loadConfig({ RTC_PORT: '70000' })).toThrow(/Invalid RTC_PORT/);
  });

  it('reads role library settings', () => {
    const config = loadConfig({
      CONFIG_DIR: '/app/config',
      ROLE_LIBRARY_DIR: '/data/roles',
      ROLE_LIBRARY_URLS: 'https://a.test/x.json, https://b.test/y.json',
      ROLE_LIBRARY_WATCH: 'true',
    });
    expect(config).toMatchObject({
      configDir: '/app/config',
      roleLibraryDir: '/data/roles',
      roleLibraryUrls: ['https://a.test/x.json', 'https://b.test/y.json'],
      roleLibraryWatch: true,
    });
    expect(() => loadConfig({ ROLE_LIBRARY_URLS: 'file:///etc/passwd' })).toThrow(/Invalid/);
  });

  it('reads MAX_PLAYERS', () => {
    expect(loadConfig({ MAX_PLAYERS: '12' }).maxPlayers).toBe(12);
  });

  it('reads PUBLIC_URL and derives the announced address', () => {
    const config = loadConfig({ PUBLIC_URL: 'https://town.example.org/' });
    expect(config.publicUrl).toBe('https://town.example.org');
    expect(config.voice?.announcedAddress).toBe('town.example.org');
    expect(
      loadConfig({ PUBLIC_URL: 'https://town.example.org', RTC_ANNOUNCED_ADDRESS: '203.0.113.5' })
        .voice?.announcedAddress,
    ).toBe('203.0.113.5');
    expect(loadConfig({ PUBLIC_URL: 'http://localhost:3000' }).voice?.announcedAddress).toBe(
      undefined,
    );
    expect(() => loadConfig({ PUBLIC_URL: 'ftp://x' })).toThrow(/Invalid PUBLIC_URL/);
    expect(() => loadConfig({ PUBLIC_URL: 'https://x.org/app' })).toThrow(/Invalid PUBLIC_URL/);
  });

  it('reads proxy, room and rate limit settings', () => {
    expect(loadConfig({ TRUST_PROXY: 'true' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: 'loopback,uniquelocal' }).trustProxy).toBe(
      'loopback,uniquelocal',
    );
    expect(
      loadConfig({ ROOM_IDLE_TIMEOUT: '60', ROOM_MAX_AGE: '120', MAX_ROOMS: '5' }).rooms,
    ).toEqual({ idleTimeoutMs: 60_000, maxAgeMs: 120_000, maxRooms: 5 });
    expect(loadConfig({ RATE_LIMIT_ENABLED: 'false' }).rateLimit).toBeUndefined();
    expect(
      loadConfig({ RATE_LIMIT_CREATE_ROOM_PER_MINUTE: '3' }).rateLimit?.createRoomPerMinute,
    ).toBe(3);
  });

  it.each([
    { PORT: 'abc' },
    { PORT: '0' },
    { MAX_PLAYERS: '-1' },
    { MAX_PLAYERS: '2.5' },
    { MAX_ROOMS: '0' },
    { ROOM_IDLE_TIMEOUT: 'x' },
  ])('rejects invalid values %o', (env) => {
    expect(() => loadConfig(env)).toThrow(/Invalid/);
  });
});

describe('hardening', () => {
  it('rate limits room creation per IP', async () => {
    const app = await buildApp({
      ...baseConfig,
      rateLimit: {
        apiPerMinute: 100,
        createRoomPerMinute: 2,
        joinRoomPerMinute: 100,
        socket: DEFAULT_SOCKET_RATE_LIMITS,
      },
    });
    const create = () =>
      app.inject({ method: 'POST', url: '/api/rooms', payload: { name: 'Alice' } });
    expect((await create()).statusCode).toBe(201);
    expect((await create()).statusCode).toBe(201);
    const limited = await create();
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('RATE_LIMITED');
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    await app.close();
  });

  it('rejects room creation when the server is full', async () => {
    const app = await buildApp({
      ...baseConfig,
      rooms: { idleTimeoutMs: 1000, maxAgeMs: 1000, maxRooms: 1 },
    });
    const create = () =>
      app.inject({ method: 'POST', url: '/api/rooms', payload: { name: 'Alice' } });
    expect((await create()).statusCode).toBe(201);
    const full = await create();
    expect(full.statusCode).toBe(503);
    expect(full.json().error.code).toBe('SERVER_FULL');
    await app.close();
  });

  it('rejects large bodies and names with control characters', async () => {
    const app = await buildApp(baseConfig);
    const big = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: { name: 'A', pad: 'x'.repeat(20_000) },
    });
    expect(big.statusCode).toBe(413);
    const bad = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      payload: { name: 'Al\u0007ice' },
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION_ERROR');
    await app.close();
  });
});

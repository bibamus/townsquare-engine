import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';

const baseConfig = { version: '0.0.0', webDistDir: undefined, maxPlayers: 20 };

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
      webDistDir: undefined,
      maxPlayers: 20,
    });
  });

  it('reads MAX_PLAYERS', () => {
    expect(loadConfig({ MAX_PLAYERS: '12' }).maxPlayers).toBe(12);
  });

  it.each([{ PORT: 'abc' }, { PORT: '0' }, { MAX_PLAYERS: '-1' }, { MAX_PLAYERS: '2.5' }])(
    'rejects invalid values %o',
    (env) => {
      expect(() => loadConfig(env)).toThrow(/Invalid/);
    },
  );
});

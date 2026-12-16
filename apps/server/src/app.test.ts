import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { DEFAULT_CONFIG_DIR, loadConfig } from './config.js';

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
      webDistDir: undefined,
      maxPlayers: 20,
      configDir: DEFAULT_CONFIG_DIR,
      roleLibraryDir: undefined,
      roleLibraryUrls: [],
      roleLibraryWatch: false,
    });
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

  it.each([{ PORT: 'abc' }, { PORT: '0' }, { MAX_PLAYERS: '-1' }, { MAX_PLAYERS: '2.5' }])(
    'rejects invalid values %o',
    (env) => {
      expect(() => loadConfig(env)).toThrow(/Invalid/);
    },
  );
});

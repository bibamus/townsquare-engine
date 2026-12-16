import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG_DIR } from '../config.js';
import { RoleRegistry, loadSetupTable } from './role-registry.js';

let dir: string;
const log = { info: vi.fn(), warn: vi.fn() };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'townsquare-roles-'));
  log.info.mockReset();
  log.warn.mockReset();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const role = (id: string, extra: object = {}) => ({
  id,
  name: id.toUpperCase(),
  team: 'townsfolk',
  ability: `${id} ability`,
  ...extra,
});

describe('RoleRegistry', () => {
  it('loads the bundled demo library and setup table', async () => {
    const registry = await RoleRegistry.create({ configDir: DEFAULT_CONFIG_DIR });
    expect(registry.libraries.map((l) => [l.id, l.source])).toEqual([['demo', 'demo']]);
    expect(registry.catalog.getEdition('lanternvale')?.roles).toHaveLength(21);
    expect(loadSetupTable(DEFAULT_CONFIG_DIR).rows.length).toBeGreaterThan(0);
  });

  it('fails on an invalid bundled library', async () => {
    mkdirSync(join(dir, 'roles'));
    writeFileSync(join(dir, 'roles', 'bad.json'), '{"roles": 1}');
    await expect(RoleRegistry.create({ configDir: dir })).rejects.toThrow(/bad\.json/);
  });

  it('layers operator libraries over the demo and skips invalid ones', async () => {
    const operator = join(dir, 'operator');
    mkdirSync(operator);
    writeFileSync(join(operator, 'a.json'), JSON.stringify([role('lanternbearer'), role('extra')]));
    writeFileSync(join(operator, 'broken.json'), '{ nope');
    writeFileSync(join(operator, 'notes.txt'), 'ignored');

    const registry = await RoleRegistry.create({
      configDir: DEFAULT_CONFIG_DIR,
      roleLibraryDir: operator,
      log,
    });
    expect(registry.libraries.map((l) => [l.id, l.source])).toEqual([
      ['demo', 'demo'],
      ['a', 'operator-library'],
    ]);
    expect(registry.catalog.get('lanternbearer')).toMatchObject({
      source: 'operator-library',
      role: { ability: 'lanternbearer ability' },
    });
    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/broken\.json: invalid JSON/));
  });

  it('warns about a missing operator directory', async () => {
    const registry = await RoleRegistry.create({
      configDir: DEFAULT_CONFIG_DIR,
      roleLibraryDir: join(dir, 'missing'),
      log,
    });
    expect(registry.libraries).toHaveLength(1);
    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/Cannot read ROLE_LIBRARY_DIR/));
  });

  it('downloads libraries from URLs', async () => {
    const fetch = vi.fn(async (url: string | URL | Request) =>
      String(url).includes('fail')
        ? new Response('', { status: 500 })
        : new Response(JSON.stringify({ id: 'remote', name: 'Remote', roles: [role('far')] })),
    );
    const registry = await RoleRegistry.create({
      configDir: DEFAULT_CONFIG_DIR,
      roleLibraryUrls: ['https://example.test/lib.json', 'https://example.test/fail.json'],
      fetch: fetch as typeof globalThis.fetch,
      log,
    });
    expect(registry.catalog.get('far')?.libraryId).toBe('remote');
    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/fail\.json: HTTP 500/));
  });

  it('reloads the operator directory', async () => {
    const registry = await RoleRegistry.create({
      configDir: DEFAULT_CONFIG_DIR,
      roleLibraryDir: dir,
    });
    expect(registry.catalog.get('late')).toBeUndefined();
    writeFileSync(join(dir, 'late.json'), JSON.stringify([role('late')]));
    await registry.reload();
    expect(registry.catalog.get('late')).toBeDefined();
  });
});

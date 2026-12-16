import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RoleCatalog,
  exportScript,
  parseRoleLibrary,
  resolveScript,
  type LibraryLayer,
  type ResolvedScript,
} from './index.js';

const readJson = (url: URL): unknown => JSON.parse(readFileSync(url, 'utf8'));
const configFile = (path: string) => new URL(`../../../../config/${path}`, import.meta.url);
const fixture = (name: string) => readJson(new URL(`./__fixtures__/${name}`, import.meta.url));

function demoLayer(): LibraryLayer {
  const parsed = parseRoleLibrary(readJson(configFile('roles/demo.json')), { id: 'demo' });
  if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
  return { tier: 'demo', library: parsed.value };
}

function resolve(input: unknown, catalog = new RoleCatalog([demoLayer()])): ResolvedScript {
  const result = resolveScript(input, catalog);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  return result.value;
}

describe('parseRoleLibrary', () => {
  it('parses the bundled demo library without warnings', () => {
    const parsed = parseRoleLibrary(readJson(configFile('roles/demo.json')), { id: 'demo' });
    expect(parsed.ok && parsed.warnings).toEqual([]);
    if (!parsed.ok) return;
    const teams = new Set(parsed.value.roles.map((r) => r.team));
    expect(teams).toEqual(
      new Set(['townsfolk', 'outsider', 'minion', 'demon', 'traveller', 'fabled', 'loric']),
    );
    expect(parsed.value.nightOrderSpecials.map((s) => s.id)).toEqual([
      'dusk',
      'minioninfo',
      'demoninfo',
      'dawn',
    ]);
  });

  it('accepts a plain array of characters and skips _meta', () => {
    const parsed = parseRoleLibrary(fixture('homebrew.json'), { id: 'room', name: 'Room' });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toMatchObject({ id: 'room', name: 'Room', priority: 0 });
    expect(parsed.value.roles).toHaveLength(7);
  });

  it('normalises ids, legacy team spelling, aliases and relative images', () => {
    const parsed = parseRoleLibrary(
      {
        id: 'lib',
        name: 'Lib',
        imageBaseUrl: 'https://cdn.example/icons/',
        roles: [
          { id: 'Some_Role', name: 'Some Role', team: 'traveler', image: 'some.png' },
          {
            id: 'abs',
            name: 'Abs',
            team: 'demon',
            ability: 'x',
            image: ['https://x/a.png', 'b.png'],
          },
        ],
        aliases: { 'Old Name': 'some_role' },
      },
      { id: 'fallback' },
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.roles[0]).toEqual({
      id: 'somerole',
      name: 'Some Role',
      team: 'traveller',
      ability: '',
      image: 'https://cdn.example/icons/some.png',
    });
    expect(parsed.value.roles[1]!.image).toEqual([
      'https://x/a.png',
      'https://cdn.example/icons/b.png',
    ]);
    expect(parsed.value.aliases).toEqual({ oldname: 'somerole' });
  });

  it('reports schema errors with paths', () => {
    const parsed = parseRoleLibrary(
      { id: 'lib', name: 'Lib', roles: [{ id: 'x', name: 'X', team: 'wizard' }] },
      { id: 'lib' },
    );
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors[0]).toMatch(/^roles\.0\.team: /);
  });

  it('warns about duplicates and unknown edition entries', () => {
    const parsed = parseRoleLibrary(
      {
        id: 'lib',
        name: 'Lib',
        editions: [{ id: 'e', name: 'E', roles: ['a', 'missing'] }],
        roles: [
          { id: 'a', name: 'A', team: 'townsfolk' },
          { id: 'a', name: 'A2', team: 'townsfolk' },
        ],
      },
      { id: 'lib' },
    );
    expect(parsed.ok && parsed.warnings).toEqual([
      'Duplicate character id "a" (last one wins)',
      'Edition "e" references unknown character "missing"',
    ]);
  });
});

describe('RoleCatalog', () => {
  const lib = (id: string, priority: number, roles: object[]) => {
    const parsed = parseRoleLibrary({ id, name: id, priority, roles }, { id });
    if (!parsed.ok) throw new Error(parsed.errors.join());
    return parsed.value;
  };

  it('ranks by tier, then priority, merging field by field', () => {
    const catalog = new RoleCatalog([
      {
        tier: 'room-library',
        library: lib('room', 0, [{ id: 'x', name: 'Room X', team: 'townsfolk' }]),
      },
      {
        tier: 'operator-library',
        library: lib('op-high', 5, [
          { id: 'x', name: 'Op X', team: 'townsfolk', ability: 'Op ability' },
        ]),
      },
      {
        tier: 'operator-library',
        library: lib('op-low', 1, [{ id: 'x', name: 'Low X', team: 'minion', flavor: 'low' }]),
      },
      { tier: 'demo', library: lib('demo', 100, [{ id: 'x', name: 'Demo X', team: 'demon' }]) },
    ]);
    expect(catalog.get('x')).toEqual({
      role: { id: 'x', name: 'Room X', team: 'townsfolk', ability: '', flavor: 'low' },
      source: 'room-library',
      libraryId: 'room',
    });
  });

  it('applies aliases and ID normalisation on lookup', () => {
    const catalog = new RoleCatalog([demoLayer()]);
    expect(catalog.get('Lantern Bearer')?.role.id).toBe('lanternbearer');
    expect(catalog.get('lantern_bearer')?.role.id).toBe('lanternbearer');
    expect(catalog.getEdition('LanternVale')?.roles).toHaveLength(21);
  });
});

describe('resolveScript', () => {
  it('resolves the bundled demo script from the demo library', () => {
    const script = resolve(readJson(configFile('scripts/demo.json')));
    expect(script.warnings).toEqual([]);
    expect(script.meta.name).toBe('Lanternvale');
    expect(script.roles).toHaveLength(21);
    expect(script.roles.every((r) => r.source === 'demo')).toBe(true);
    expect(script.jinxes).toEqual([
      { a: 'nightmaw', b: 'herbwife', reason: expect.any(String) },
      { a: 'forger', b: 'stargazer', reason: expect.any(String) },
    ]);
  });

  it('builds the numeric night order including night order specials', () => {
    const script = resolve(readJson(configFile('scripts/demo.json')));
    expect(script.nightOrder.firstNight.map((e) => e.id)).toEqual([
      'dusk',
      'minioninfo',
      'demoninfo',
      'whisperer',
      'herbwife',
      'beekeeper',
      'stargazer',
      'quillwright',
      'forger',
      'dawn',
    ]);
    expect(script.nightOrder.otherNight[0]).toMatchObject({ id: 'dusk', kind: 'special' });
    expect(script.nightOrder.otherNight.at(-1)).toMatchObject({ id: 'dawn', kind: 'special' });
    expect(script.nightOrder.firstNight.find((e) => e.id === 'beekeeper')).toMatchObject({
      kind: 'role',
      team: 'townsfolk',
      reminder: expect.stringContaining('Point to 2 players'),
    });
  });

  it('lets _meta.firstNight / otherNight override the numeric order', () => {
    const script = resolve(fixture('meta-night-order.json'));
    expect(script.nightOrder.firstNight.map((e) => e.id)).toEqual([
      'dusk',
      'whisperer',
      'minioninfo',
      'demoninfo',
      'beekeeper',
      'dawn',
    ]);
    // Characters not listed in the explicit order (stargazer) do not wake.
    expect(script.nightOrder.otherNight.map((e) => e.id)).toEqual([
      'dusk',
      'nightmaw',
      'herbwife',
      'dawn',
    ]);
  });

  it('uses the id as name for night order steps unknown to the libraries', () => {
    const script = resolve(
      [{ id: '_meta', name: 'x', firstNight: ['customstep', 'beekeeper'] }, 'beekeeper'],
      new RoleCatalog([demoLayer()]),
    );
    expect(script.nightOrder.firstNight[0]).toEqual({
      id: 'customstep',
      name: 'customstep',
      kind: 'special',
      reminder: '',
    });
  });

  it('resolves homebrew characters of all teams inline, with jinxes and specials', () => {
    const script = resolve(fixture('homebrew.json'));
    expect(script.roles.map((r) => [r.id, r.team, r.source])).toEqual([
      ['harbourmaster', 'townsfolk', 'inline'],
      ['stowaway', 'outsider', 'inline'],
      ['kraken', 'demon', 'inline'],
      ['smuggler', 'minion', 'inline'],
      ['deckhand', 'traveller', 'inline'],
      ['lighthouse', 'fabled', 'inline'],
      ['tide', 'loric', 'inline'],
    ]);
    expect(script.meta).toMatchObject({
      name: 'Homebrew Harbour',
      bootlegger: ['A custom bootlegger rule.'],
    });
    expect(script.jinxes).toEqual([
      { a: 'kraken', b: 'harbourmaster', reason: 'The Harbourmaster cannot choose the Kraken.' },
    ]);
    expect(script.roles[0]!.image).toHaveLength(2);
    expect(script.warnings).toEqual([]);
  });

  it('handles legacy IDs, deprecated objects, partial overrides and unknown IDs', () => {
    const script = resolve(fixture('legacy.json'));
    expect(script.roles.map((r) => [r.id, r.source])).toEqual([
      ['lanternbearer', 'demo'],
      ['beekeeper', 'demo'],
      ['herbwife', 'demo'],
      ['stargazer', 'inline'],
      ['wanderer', 'inline'],
      ['nightmaw', 'demo'],
      ['washerwoman', 'placeholder'],
    ]);
    const stargazer = script.roles.find((r) => r.id === 'stargazer')!;
    expect(stargazer.name).toBe('Star Watcher');
    expect(stargazer.ability).toMatch(/3 players/); // filled in from the library
    expect(script.roles.find((r) => r.id === 'wanderer')).toMatchObject({
      team: 'traveller',
      customField: { kept: true },
    });
    expect(script.roles.at(-1)).toMatchObject({ name: 'Unknown (washerwoman)', team: 'townsfolk' });
    expect(script.warnings).toEqual([
      'Ignored duplicate character "lanternbearer"',
      'Unknown character "washerwoman" – added as a placeholder',
    ]);
    expect(script.meta.name).toBe('Custom Script');
  });

  it('prefers room library definitions over the demo library', () => {
    const room = parseRoleLibrary(
      [{ id: 'beekeeper', name: 'Room Beekeeper', team: 'townsfolk', ability: 'Room text' }],
      { id: 'room' },
    );
    if (!room.ok) throw new Error();
    const catalog = new RoleCatalog([demoLayer()]).with({
      tier: 'room-library',
      library: room.value,
    });
    const script = resolve(
      ['beekeeper', 'herbwife', 'nightmaw', 'whisperer', 'stargazer'],
      catalog,
    );
    expect(script.roles[0]).toMatchObject({ name: 'Room Beekeeper', source: 'room-library' });
    // Night order fields are merged in from the lower-ranked demo library.
    expect(script.roles[0]!.firstNight).toBe(30);
  });

  it('warns about unknown special features and unusual script sizes', () => {
    const script = resolve([
      {
        id: 'x',
        name: 'X',
        team: 'townsfolk',
        ability: '',
        special: [{ type: 'magic', name: 'foo' }],
      },
    ]);
    expect(script.warnings).toEqual([
      'Official scripts have 5–201 items; this one has 1',
      'Character "x" uses an unknown special feature (magic/foo)',
    ]);
  });

  it.each([
    [{}, 'A script must be a JSON array'],
    [[], 'The script is empty'],
    [[42], 'Item 1: must be a character ID string or an object'],
    [[{ name: 'no id' }], 'Item 1: id: '],
    [[{ id: 'x', team: 'wizard' }], 'Item 1 (x): team: '],
    [[{ id: '_meta', name: 5 }], 'Item 1 (_meta) name: '],
  ])('rejects invalid input %j', (input, message) => {
    const result = resolveScript(input, new RoleCatalog([demoLayer()]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toContain(message);
  });
});

describe('exportScript', () => {
  it('round-trips canonical scripts losslessly', () => {
    for (const input of [
      fixture('homebrew.json'),
      fixture('meta-night-order.json'),
      readJson(configFile('scripts/demo.json')),
    ]) {
      expect(exportScript(resolve(input))).toEqual(input);
    }
  });

  it('normalises legacy input but keeps extra fields', () => {
    const exported = exportScript(resolve(fixture('legacy.json')));
    expect(exported).toEqual([
      { id: 'lanternbearer' },
      'beekeeper',
      'herbwife',
      { id: 'stargazer', name: 'Star Watcher' },
      {
        id: 'wanderer',
        name: 'Wanderer',
        team: 'traveller',
        ability: 'Legacy traveller spelling.',
        customField: { kept: true },
      },
      'nightmaw',
      'washerwoman',
    ]);
  });

  it('strict mode drops unknown fields and expands partial overrides', () => {
    const exported = exportScript(resolve(fixture('legacy.json')), { strict: true });
    expect(exported[3]).toMatchObject({
      id: 'stargazer',
      name: 'Star Watcher',
      team: 'townsfolk',
      ability: expect.any(String),
    });
    expect(exported[4]).not.toHaveProperty('customField');
  });

  it('full mode writes complete definitions for every known character', () => {
    const exported = exportScript(resolve(readJson(configFile('scripts/demo.json'))), {
      mode: 'full',
    });
    expect(exported[0]).toMatchObject({ id: '_meta', name: 'Lanternvale' });
    expect(exported[1]).toMatchObject({
      id: 'lanternbearer',
      name: 'Lantern Bearer',
      team: 'townsfolk',
    });
    expect(exported[1]).not.toHaveProperty('source');
    // A full export no longer needs the library.
    const reimported = resolve(exported, new RoleCatalog([]));
    expect(reimported.roles.every((r) => r.source === 'inline')).toBe(true);
  });
});

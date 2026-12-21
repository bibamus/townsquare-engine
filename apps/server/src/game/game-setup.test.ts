import { describe, expect, it } from 'vitest';
import { RoleCatalog, parseRoleLibrary, type SetupTable } from '@townsquare/shared';
import { AppError } from '../errors.js';
import { GameSetup } from './game-setup.js';

const sel = (name: string) => [{ type: 'selection', name }];

const library = parseRoleLibrary(
  {
    id: 'test',
    name: 'Test',
    editions: [{ id: 'ed', name: 'Edition', roles: ['t1', 't2', 't3', 'o1', 'm1', 'd1'] }],
    roles: [
      { id: 't1', name: 'T1', team: 'townsfolk', ability: '', reminders: ['Wrong'] },
      { id: 't2', name: 'T2', team: 'townsfolk', ability: '' },
      { id: 't3', name: 'T3', team: 'townsfolk', ability: '' },
      { id: 't4', name: 'T4', team: 'townsfolk', ability: '', special: sel('bag-disabled') },
      { id: 'o1', name: 'O1', team: 'outsider', ability: '', setup: true },
      { id: 'm1', name: 'M1', team: 'minion', ability: '', remindersGlobal: ['Global'] },
      { id: 'd1', name: 'D1', team: 'demon', ability: '' },
      { id: 'd2', name: 'D2', team: 'demon', ability: '', special: sel('bag-duplicate') },
      {
        id: 'tr',
        name: 'Traveller',
        team: 'traveller',
        ability: '',
        reminders: ['Public'],
        special: [{ type: 'reminder', name: 'public' }],
      },
      { id: 'fab', name: 'Fabled', team: 'fabled', ability: '' },
    ],
  },
  { id: 'test' },
);
if (!library.ok) throw new Error(library.errors.join());
const catalog = new RoleCatalog([{ tier: 'demo', library: library.value }]);

const table: SetupTable = {
  rows: [
    { players: 3, townsfolk: 1, outsider: 0, minion: 1, demon: 1 },
    { players: 5, townsfolk: 3, outsider: 0, minion: 1, demon: 1 },
    { players: 6, townsfolk: 3, outsider: 1, minion: 1, demon: 1 },
    { players: 7, townsfolk: 3, outsider: 0, minion: 1, demon: 3 },
  ],
};

let seed = 0;
const seeded = (max: number) => (seed = (seed * 31 + 7) % 9973) % max;

function create(players: number) {
  const setup = new GameSetup({ catalog: () => catalog, setupTable: table, randomInt: seeded });
  const ids = Array.from({ length: players }, (_, i) => `p${i}`);
  for (const id of ids) setup.addSeat(id);
  return { setup, ids, seatIds: () => setup.view('st', true).seats.map((s) => s.id) };
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as AppError).code;
  }
  return undefined;
};

describe('GameSetup', () => {
  it('loads an edition as a script', () => {
    const { setup } = create(0);
    setup.loadEdition('ed');
    const view = setup.view('st', true);
    expect(view.script?.meta.name).toBe('Edition');
    expect(view.script?.roles.map((r) => r.id)).toEqual(['t1', 't2', 't3', 'o1', 'm1', 'd1']);
    expect(code(() => setup.loadEdition('nope'))).toBe('NOT_FOUND');
  });

  it('rejects invalid scripts', () => {
    const { setup } = create(0);
    expect(code(() => setup.loadScript({}))).toBe('INVALID_SCRIPT');
    expect(code(() => setup.loadScript([{ id: 'x', team: 'nope' }]))).toBe('INVALID_SCRIPT');
  });

  it('randomises a bag that matches the setup table and respects specials', () => {
    for (let run = 0; run < 30; run++) {
      const { setup } = create(5);
      setup.loadScript(['t1', 't2', 't3', 't4', 'o1', 'm1', 'd1']);
      setup.randomize();
      const view = setup.view('st', true);
      const roles = view.seats.map((s) => s.roleId);
      expect(roles.every(Boolean)).toBe(true);
      expect(new Set(roles).size).toBe(5);
      expect(roles).not.toContain('t4');
      expect(roles.filter((r) => r === 'm1' || r === 'd1').sort()).toEqual(['d1', 'm1']);
      expect(view.storyteller?.assignmentWarnings).toEqual([]);
    }
  });

  it('fills shortages with bag-duplicate characters only', () => {
    const { setup } = create(7);
    setup.loadScript(['t1', 't2', 't3', 'm1', 'd2']);
    setup.randomize();
    const roles = setup.view('st', true).seats.map((s) => s.roleId);
    expect(roles.filter((r) => r === 'd2')).toHaveLength(3);

    setup.loadScript(['t1', 't2', 't3', 'm1', 'd1']);
    expect(code(() => setup.randomize())).toBe('SETUP_FAILED');
  });

  it('deals the storyteller-chosen bag to non-traveller seats at random', () => {
    const { setup, ids, seatIds } = create(4);
    expect(code(() => setup.setBag(['t1']))).toBe('SETUP_FAILED');
    setup.loadScript(['t1', 't2', 'm1', 'd1', 'd2', 'tr', 'fab']);
    expect(code(() => setup.setBag(['tr']))).toBe('ROLE_NOT_FOUND');
    expect(code(() => setup.setBag(['fab']))).toBe('ROLE_NOT_FOUND');
    expect(code(() => setup.setBag(['nope']))).toBe('ROLE_NOT_FOUND');

    setup.assignRole(seatIds()[3]!, 'tr');
    setup.setBag(['t1', 'm1']);
    expect(code(() => setup.dealBag())).toBe('SETUP_FAILED');

    setup.setBag(['t1', 'd2', 'd2']);
    expect(setup.view('st', true).storyteller?.bag).toEqual(['t1', 'd2', 'd2']);
    expect(setup.view(ids[0]!, false).storyteller).toBeUndefined();

    const deals = new Set<string>();
    for (let i = 0; i < 20; i++) {
      setup.dealBag();
      const roles = setup.view('st', true).seats.map((s) => s.roleId);
      expect(roles[3]).toBe('tr');
      expect(roles.slice(0, 3).sort()).toEqual(['d2', 'd2', 't1']);
      deals.add(roles.join());
    }
    expect(deals.size).toBeGreaterThan(1);
    // Each player only sees their own character.
    expect(setup.view(ids[0]!, false).seats.filter((s) => s.roleId).length).toBe(2);

    // Characters that leave the script leave the bag.
    setup.loadScript(['t1', 'm1', 'd1']);
    expect(setup.view('st', true).storyteller?.bag).toEqual(['t1']);
  });

  it('fills the bag randomly from the setup table', () => {
    const { setup } = create(5);
    setup.loadScript(['t1', 't2', 't3', 't4', 'o1', 'm1', 'd1']);
    setup.fillBag();
    const bag = setup.view('st', true).storyteller?.bag ?? [];
    expect(bag).toHaveLength(5);
    expect(bag).not.toContain('t4');
    expect(setup.view('st', true).seats.every((s) => !s.roleId)).toBe(true);
  });

  it('fails without a matching table row and skips travellers', () => {
    const { setup, seatIds } = create(4);
    setup.loadScript(['t1', 't2', 't3', 'm1', 'd1', 'tr']);
    expect(code(() => setup.randomize())).toBe('SETUP_FAILED');

    setup.assignRole(seatIds()[0]!, 'tr');
    setup.randomize();
    const seats = setup.view('st', true).seats;
    expect(seats[0]?.roleId).toBe('tr');
    expect(seats.slice(1).every((s) => s.roleId && s.roleId !== 'tr')).toBe(true);
  });

  it('hides characters from other players except travellers', () => {
    const { setup, ids, seatIds } = create(3);
    setup.loadScript(['t1', 'm1', 'd1', 'tr']);
    const [a, b, c] = seatIds();
    setup.assignRole(a!, 't1');
    setup.assignRole(b!, 'm1');
    setup.assignRole(c!, 'tr');

    const view = setup.view(ids[0]!, false);
    expect(view.storyteller).toBeUndefined();
    expect(view.seats.map((s) => s.roleId)).toEqual(['t1', undefined, 'tr']);
    expect(setup.view('st', true).seats.map((s) => s.roleId)).toEqual(['t1', 'm1', 'tr']);
  });

  it('validates assignments and reports warnings', () => {
    const { setup, seatIds } = create(5);
    expect(setup.view('st', true).storyteller?.assignmentWarnings).toEqual([]);
    setup.loadScript(['t1', 't2', 'o1', 'm1', 'd1', 'fab', 'ghost']);
    const seats = seatIds();
    expect(code(() => setup.assignRole(seats[0]!, 't3'))).toBe('ROLE_NOT_FOUND');
    expect(code(() => setup.assignRole(seats[0]!, 'fab'))).toBe('ROLE_NOT_FOUND');
    expect(code(() => setup.assignRole('nope', 't1'))).toBe('SEAT_NOT_FOUND');

    ['t1', 't1', 'o1', 'm1', 'ghost'].forEach((role, i) => setup.assignRole(seats[i]!, role));
    const warnings = setup.view('st', true).storyteller?.assignmentWarnings ?? [];
    expect(warnings).toEqual([
      expect.stringMatching(/\(outsider 1\/0, demon 0\/1\) – a character in play modifies setup$/),
      '"T1" is assigned 2 times',
      '"ghost" is an unknown character',
    ]);

    setup.assignRole(seats[4]!, null);
    expect(setup.view('st', true).storyteller?.assignmentWarnings[0]).toBe(
      '1 seat(s) have no character',
    );
  });

  it('reorders seats and keeps seats in sync with players', () => {
    const { setup, seatIds } = create(3);
    const [a, b, c] = seatIds();
    setup.reorderSeats([c!, a!, b!]);
    expect(seatIds()).toEqual([c, a, b]);
    expect(code(() => setup.reorderSeats([a!, b!]))).toBe('VALIDATION_ERROR');
    expect(code(() => setup.reorderSeats([a!, b!, 'x']))).toBe('SEAT_NOT_FOUND');
    setup.removeSeat('p0');
    expect(seatIds()).toEqual([c, b]);
  });

  it('sets fabled/loric tokens from the script or the libraries', () => {
    const { setup } = create(0);
    setup.loadScript(['t1', 'm1', 'd1']);
    setup.setTokens(['fab', 'fab']);
    expect(setup.view('p0', false).tokens.map((t) => t.id)).toEqual(['fab']);
    expect(code(() => setup.setTokens(['t1']))).toBe('ROLE_NOT_FOUND');
  });

  it('re-resolves the script when the room library changes', () => {
    const { setup } = create(0);
    setup.loadScript(['t1', 'm1', 'homebrew']);
    expect(setup.view('st', true).script?.roles[2]?.source).toBe('placeholder');

    setup.setRoomLibrary([{ id: 'homebrew', name: 'Homebrew', team: 'demon', ability: 'x' }]);
    const view = setup.view('st', true);
    expect(view.script?.roles[2]).toMatchObject({ name: 'Homebrew', source: 'room-library' });
    expect(view.storyteller?.roomLibrary).toMatchObject({ source: 'room-library', roleCount: 1 });
    expect(code(() => setup.setRoomLibrary({ nope: true }))).toBe('INVALID_LIBRARY');

    setup.setRoomLibrary(null);
    expect(setup.view('st', true).script?.roles[2]?.source).toBe('placeholder');
  });

  it('exports the script', () => {
    const { setup } = create(0);
    expect(code(() => setup.exportScript({}))).toBe('INVALID_SCRIPT');
    setup.loadScript([{ id: '_meta', name: 'X' }, 't1', 'm1']);
    expect(setup.exportScript({})).toEqual([{ id: '_meta', name: 'X' }, 't1', 'm1']);
    expect(setup.exportScript({ mode: 'full' })[1]).toMatchObject({ id: 't1', name: 'T1' });
  });

  it('tracks life, alignment and drunk/poisoned markers', () => {
    const { setup, ids, seatIds } = create(3);
    setup.loadScript(['t1', 'm1', 'd1', 'tr']);
    const [a, b] = seatIds();
    setup.assignRole(a!, 't1');
    setup.setAlive(a!, false);
    setup.setAlignment(a!, 'evil');
    setup.setStatus(b!, { poisoned: true });

    const st = setup.view('st', true).seats;
    expect(st[0]).toMatchObject({ alive: false, alignment: 'evil', drunk: false });
    expect(st[1]).toMatchObject({ alive: true, poisoned: true });

    const own = setup.view(ids[0]!, false).seats;
    expect(own[0]).toMatchObject({ roleId: 't1', alive: false, alignment: 'evil' });
    expect(own[1]).toEqual({
      id: b,
      playerId: ids[1],
      alive: true,
      ghostVoteUsed: false,
      reminders: [],
    });
    expect(setup.view(ids[1]!, false).seats[0]).toEqual({
      id: a,
      playerId: ids[0],
      alive: false,
      ghostVoteUsed: false,
      reminders: [],
    });

    setup.assignRole(a!, 'm1');
    expect(setup.view('st', true).seats[0]?.alignment).toBeUndefined();
    expect(code(() => setup.setAlive('nope', true))).toBe('SEAT_NOT_FOUND');
  });

  it('places reminders and shows only public ones to players', () => {
    const { setup, ids, seatIds } = create(3);
    setup.loadScript(['t1', 'm1', 'd1', 'tr']);
    const [a] = seatIds();
    const wrong = setup.addReminder(a!, 't1', 'Wrong');
    setup.addReminder(a!, 'M1', 'Global');
    setup.addReminder(a!, 'tr', 'Public');
    setup.addReminder(a!, null, 'Note');
    expect(code(() => setup.addReminder(a!, 't1', 'Nope'))).toBe('VALIDATION_ERROR');
    expect(code(() => setup.addReminder(a!, 'x', 'Wrong'))).toBe('ROLE_NOT_FOUND');

    const texts = (viewer: string, st: boolean) =>
      setup.view(viewer, st).seats[0]?.reminders.map((r) => r.text);
    expect(texts('st', true)).toEqual(['Wrong', 'Global', 'Public', 'Note']);
    expect(texts(ids[0]!, false)).toEqual(['Public']);
    expect(setup.view('st', true).seats[0]?.reminders[1]?.roleId).toBe('m1');

    setup.removeReminder(a!, wrong.id);
    expect(texts('st', true)).toEqual(['Global', 'Public', 'Note']);
    expect(code(() => setup.removeReminder(a!, wrong.id))).toBe('NOT_FOUND');

    setup.loadScript(['t1', 'm1', 'd1']);
    expect(texts('st', true)).toEqual(['Global', 'Note']);
  });

  it('keeps private player notes per player and seat', () => {
    const { setup, ids, seatIds } = create(3);
    setup.loadScript(['t1', 'm1', 'd1', 'tr']);
    const [a, b, c] = seatIds();
    const [p0, p1, p2] = ids;
    setup.setNoteRole(p0!, b!, 'M1');
    const guess = setup.addNoteReminder(p0!, b!, 't1', 'Wrong');
    setup.addNoteReminder(p0!, c!, null, 'Claims T1');
    expect(code(() => setup.setNoteRole(p0!, b!, 'fab'))).toBe('ROLE_NOT_FOUND');
    expect(code(() => setup.addNoteReminder(p0!, b!, 't1', 'Nope'))).toBe('VALIDATION_ERROR');
    expect(code(() => setup.setNoteRole(p0!, 'nope', 't1'))).toBe('SEAT_NOT_FOUND');

    const notes = (viewer: string, st = false) => setup.view(viewer, st).seats.map((s) => s.note);
    expect(notes(p0!)).toEqual([
      undefined,
      { roleId: 'm1', reminders: [{ id: guess.id, roleId: 't1', text: 'Wrong' }] },
      { reminders: [expect.objectContaining({ roleId: null, text: 'Claims T1' })] },
    ]);
    expect(notes(p1!)).toEqual([undefined, undefined, undefined]);
    expect(notes('st', true)).toEqual([undefined, undefined, undefined]);
    expect(setup.view(p0!, false).seats[1]?.roleId).toBeUndefined();

    setup.removeNoteReminder(p0!, b!, guess.id);
    setup.setNoteRole(p0!, b!, null);
    expect(notes(p0!)[1]).toBeUndefined();
    expect(code(() => setup.removeNoteReminder(p0!, b!, guess.id))).toBe('NOT_FOUND');

    // A script without the character drops the guess; a leaving player takes their notes along.
    setup.setNoteRole(p1!, a!, 't1');
    setup.setNoteRole(p2!, b!, 'm1');
    setup.loadScript(['t2', 'm1', 'd1']);
    expect(notes(p1!)[0]).toBeUndefined();
    setup.removeSeat(p1!);
    expect(notes(p2!)).toEqual([undefined, undefined]);
    expect(notes(p0!)[1]).toEqual({ reminders: [expect.objectContaining({ text: 'Claims T1' })] });

    setup.resetForNewGame();
    expect(notes(p0!)).toEqual([undefined, undefined]);
  });
});

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedRole, RoleCatalogResponse, RoomState } from '@townsquare/shared';
import type { SetupActions } from '../lib/useRoomConnection.js';
import { gameView, voiceView } from '../test/fixtures.js';
import { MyCharacter, ScriptSheet } from './ScriptSheet.js';
import { ScriptPanel } from './ScriptPanel.js';
import { SetupPanel } from './SetupPanel.js';

const role = (id: string, team: ResolvedRole['team'], extra: Partial<ResolvedRole> = {}) =>
  ({
    id,
    name: id.toUpperCase(),
    team,
    ability: `${id} ability`,
    source: 'demo',
    ...extra,
  }) as ResolvedRole;

const roles = [
  role('alpha', 'townsfolk'),
  role('beta', 'minion'),
  role('gamma', 'demon'),
  role('mystery', 'townsfolk', { source: 'placeholder', name: 'Unknown (mystery)' }),
  role('myth', 'fabled'),
];

const state: RoomState = {
  code: 'ABC234',
  storytellerId: 'st',
  maxPlayers: 20,
  participants: [
    { id: 'st', name: 'Story', role: 'storyteller', connected: true },
    { id: 'a', name: 'Alice', role: 'player', connected: true },
    { id: 'b', name: 'Bob', role: 'player', connected: true },
  ],
  setup: {
    script: {
      meta: { id: '_meta', name: 'Test Script', author: 'Someone' },
      roles,
      jinxes: [{ a: 'alpha', b: 'gamma', reason: 'They do not get along' }],
      nightOrder: {
        firstNight: [{ id: 'beta', name: 'BETA', kind: 'role', reminder: '' }],
        otherNight: [{ id: 'gamma', name: 'GAMMA', kind: 'role', reminder: '' }],
      },
    },
    seats: [
      {
        id: 's1',
        playerId: 'a',
        roleId: 'alpha',
        alive: true,
        ghostVoteUsed: false,
        reminders: [],
      },
      { id: 's2', playerId: 'b', alive: true, ghostVoteUsed: false, reminders: [] },
    ],
    tokens: [],
    distribution: { townsfolk: 1, outsider: 0, minion: 0, demon: 1 },
    storyteller: {
      scriptWarnings: ['Unknown character "mystery"'],
      assignmentWarnings: ['1 seat(s) have no character'],
      roomLibrary: null,
      bag: ['alpha'],
    },
  },
  game: gameView(),
  voice: voiceView(),
};

const catalog: RoleCatalogResponse = {
  libraries: [],
  roles: [{ ...role('relic', 'loric'), source: 'demo', libraryId: 'demo' }],
  editions: [{ id: 'ed', name: 'The Edition', libraryId: 'demo', roles: [] }],
  nightOrderSpecials: [],
  jinxes: [],
};

function actions(): SetupActions {
  const ok = () => vi.fn(async () => ({ ok: true }) as const);
  return {
    loadScript: ok(),
    loadEdition: ok(),
    setRoomLibrary: ok(),
    reorderSeats: ok(),
    assignRole: ok(),
    setBag: ok(),
    fillBag: vi.fn(
      async () =>
        ({
          ok: false,
          error: { code: 'SETUP_FAILED', message: 'No setup' },
        }) as const,
    ),
    dealBag: ok(),
    setTokens: ok(),
    exportScript: vi.fn(async () => ({ ok: true as const, data: [] as unknown[] })),
  };
}

afterEach(cleanup);

describe('ScriptPanel', () => {
  const renderPanel = () => {
    const a = actions();
    const onResult = vi.fn();
    render(
      <ScriptPanel
        state={state}
        actions={a}
        onResult={onResult}
        loadCatalog={async () => catalog}
      />,
    );
    return { a, onResult };
  };

  it('loads editions and pasted scripts', async () => {
    const { a } = renderPanel();
    expect(screen.getByText('Test Script')).toBeTruthy();
    await screen.findByRole('option', { name: 'The Edition' });
    fireEvent.click(screen.getByRole('button', { name: 'Load edition' }));
    await waitFor(() => expect(a.loadEdition).toHaveBeenCalledWith('ed'));

    fireEvent.change(screen.getByLabelText('Script JSON'), { target: { value: '["alpha"]' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load pasted script' }));
    await waitFor(() => expect(a.loadScript).toHaveBeenCalledWith(['alpha']));
  });

  it('reports invalid pasted JSON without sending it', async () => {
    const { a, onResult } = renderPanel();
    fireEvent.change(screen.getByLabelText('Script JSON'), { target: { value: '[nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load pasted script' }));
    await waitFor(() =>
      expect(onResult).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: false,
          error: expect.objectContaining({ message: 'The file is not valid JSON' }),
        }),
      ),
    );
    expect(a.loadScript).not.toHaveBeenCalled();
  });

  it('shows script warnings only', () => {
    renderPanel();
    const warnings = screen.getByRole('list', { name: 'Script warnings' });
    expect(within(warnings).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Deal/ })).toBeNull();
  });
});

describe('SetupPanel', () => {
  const renderPanel = (s: RoomState = state) => {
    const a = actions();
    const onResult = vi.fn();
    const onChooseScript = vi.fn();
    render(
      <SetupPanel
        state={s}
        actions={a}
        onResult={onResult}
        onChooseScript={onChooseScript}
        loadCatalog={async () => catalog}
      />,
    );
    return { a, onResult, onChooseScript };
  };

  it('builds the bag from the script characters', async () => {
    const { a, onResult } = renderPanel();
    expect(screen.queryByLabelText('Edition')).toBeNull();
    expect(screen.getByTestId('bag-size').textContent).toBe('1 / 2 characters');
    expect(screen.getByTestId('bag-count-townsfolk').textContent).toBe('1 / 1');
    // Fabled are not bag characters.
    expect(screen.queryByRole('button', { name: 'MYTH' })).toBeNull();

    const alpha = screen.getByRole('button', { name: 'ALPHA' });
    expect(alpha.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'GAMMA' }));
    await waitFor(() => expect(a.setBag).toHaveBeenCalledWith(['alpha', 'gamma']));
    fireEvent.click(alpha);
    await waitFor(() => expect(a.setBag).toHaveBeenCalledWith([]));
    fireEvent.click(screen.getByRole('button', { name: 'Add another ALPHA' }));
    await waitFor(() => expect(a.setBag).toHaveBeenCalledWith(['alpha', 'alpha']));

    fireEvent.click(screen.getByRole('button', { name: 'Random bag' }));
    await waitFor(() =>
      expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ ok: false })),
    );
  });

  it('deals only when the bag matches the players', async () => {
    const { a } = renderPanel();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Deal again' }).disabled).toBe(
      true,
    );
    cleanup();

    const full = {
      ...state,
      setup: {
        ...state.setup,
        storyteller: { ...state.setup.storyteller!, bag: ['alpha', 'gamma'] },
      },
    };
    const next = renderPanel(full);
    fireEvent.click(screen.getByRole('button', { name: 'Deal again' }));
    await waitFor(() => expect(next.a.dealBag).toHaveBeenCalled());
    expect(a.dealBag).not.toHaveBeenCalled();
  });

  it('shows warnings and reorders seats', async () => {
    const { a } = renderPanel();
    const warnings = screen.getByRole('list', { name: 'Setup warnings' });
    expect(within(warnings).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByTestId('seat-role-s1').textContent).toBe('ALPHA');

    fireEvent.click(screen.getByRole('button', { name: 'Move Bob up' }));
    await waitFor(() => expect(a.reorderSeats).toHaveBeenCalledWith(['s2', 's1']));
  });

  it('asks for a script first', () => {
    const { onChooseScript } = renderPanel({
      ...state,
      setup: { ...state.setup, script: null },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Choose script' }));
    expect(onChooseScript).toHaveBeenCalled();
  });

  it('offers fabled/loric from the script and the catalog', async () => {
    const { a } = renderPanel();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'RELIC' }));
    await waitFor(() => expect(a.setTokens).toHaveBeenCalledWith(['relic']));
    expect(screen.getByRole('checkbox', { name: 'MYTH' })).toBeTruthy();
  });
});

describe('ScriptSheet', () => {
  it('shows characters by team, jinxes and night order', () => {
    render(<ScriptSheet script={state.setup.script!} />);
    expect(screen.getByRole('heading', { name: 'Test Script' })).toBeTruthy();
    expect(screen.getByText('Townsfolk (2)')).toBeTruthy();
    expect(screen.getByText('(unknown)')).toBeTruthy();
    expect(screen.getByText('They do not get along')).toBeTruthy();
    expect(screen.getByText('BETA', { selector: 'li' })).toBeTruthy();
  });

  it('renders _meta logo, almanac link and rich text', () => {
    const script = {
      ...state.setup.script!,
      meta: {
        id: '_meta' as const,
        name: 'Logo Script',
        logo: 'https://example.com/logo.png',
        hideTitle: true,
        almanac: 'javascript:alert(1)',
        bootlegger: ['Rule with *bold* text'],
      },
    };
    const { container, rerender } = render(<ScriptSheet script={script} />);
    expect(container.querySelector('img[src="https://example.com/logo.png"]')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Logo Script' }).className).toBe('sr-only');
    expect(screen.queryByRole('link', { name: 'Almanac' })).toBeNull();
    expect(screen.getByText('bold', { selector: 'strong' })).toBeTruthy();

    rerender(
      <ScriptSheet
        script={{ ...script, meta: { ...script.meta, almanac: 'https://a.example/' } }}
      />,
    );
    expect(screen.getByRole('link', { name: 'Almanac' }).getAttribute('href')).toBe(
      'https://a.example/',
    );
  });

  it('shows the own character or a waiting message', () => {
    const { rerender } = render(<MyCharacter role={roles[0]} alive />);
    expect(screen.getByText('alpha ability')).toBeTruthy();
    expect(screen.getByTestId('own-status').textContent).toBe('Townsfolk · Good');
    rerender(<MyCharacter role={roles[0]} alignment="evil" alive={false} />);
    expect(screen.getByTestId('own-status').textContent).toBe('Townsfolk · Evil · Dead');
    rerender(<MyCharacter role={undefined} alive />);
    expect(screen.getByText(/not assigned your character/)).toBeTruthy();
  });
});

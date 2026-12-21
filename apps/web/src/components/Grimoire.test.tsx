import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedRole, RoomState } from '@townsquare/shared';
import type { GrimoireActions, NoteActions } from '../lib/useRoomConnection.js';
import { gameView, voiceView } from '../test/fixtures.js';
import { RichText } from './RichText.js';
import { SeatEditor } from './SeatEditor.js';
import { SeatNotes } from './SeatNotes.js';
import { Token } from './Token.js';
import { nearestAngle, TownSquare } from './TownSquare.js';

afterEach(cleanup);

const role = (id: string, team: ResolvedRole['team'], extra: Partial<ResolvedRole> = {}) =>
  ({ id, name: id.toUpperCase(), team, ability: '', source: 'demo', ...extra }) as ResolvedRole;

const roles = [
  role('alpha', 'townsfolk', {
    ability: 'Alpha ability.',
    reminders: ['Alpha mark'],
    image: ['https://img.example/a.png', 'https://img.example/a-evil.png'],
  }),
  role('beta', 'minion', { remindersGlobal: ['Beta global'] }),
  role('wanderer', 'traveller', { reminders: ['Seen'] }),
];

function makeState(
  overrides: Partial<RoomState['setup']> = {},
  game: Partial<RoomState['game']> = {},
): RoomState {
  return {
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
        meta: { id: '_meta', name: 'Test Script' },
        roles,
        jinxes: [],
        nightOrder: { firstNight: [], otherNight: [] },
      },
      seats: [
        {
          id: 's1',
          playerId: 'a',
          roleId: 'alpha',
          alignment: 'evil',
          alive: true,
          ghostVoteUsed: false,
          drunk: true,
          poisoned: false,
          reminders: [{ id: 'r1', roleId: 'beta', text: 'Beta global' }],
        },
        { id: 's2', playerId: 'b', alive: false, ghostVoteUsed: false, reminders: [] },
      ],
      tokens: [],
      distribution: null,
      ...overrides,
    },
    game: gameView(game),
    voice: voiceView(),
  };
}

describe('RichText', () => {
  it('renders bold text and reminder icons', () => {
    const { container } = render(<RichText text="Wake *the Demon*, mark :reminder: then sleep" />);
    expect(container.querySelector('strong')?.textContent).toBe('the Demon');
    expect(screen.getByRole('img', { name: 'reminder token' })).toBeTruthy();
    expect(container.textContent).toBe('Wake the Demon, mark  then sleep');
  });
});

describe('Token', () => {
  it('uses the alignment-specific image and falls back to initials', () => {
    const { container, rerender } = render(<Token role={roles[0]} alignment="evil" />);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('https://img.example/a-evil.png');
    fireEvent.error(img);
    expect(container.textContent).toBe('AL');
    rerender(<Token role={{ ...roles[0]!, image: 'javascript:alert(1)' }} />);
    expect(container.querySelector('img')).toBeNull();
    rerender(<Token role={undefined} />);
    expect(container.textContent).toBe('?');
  });
});

describe('TownSquare', () => {
  it('seats everyone around the circle with life state and markers', () => {
    const onSelect = vi.fn();
    render(<TownSquare state={makeState()} selfId="st" onSelectSeat={onSelect} />);
    expect(screen.getByTestId('alive-count').textContent).toBe('1 / 2 alive');
    const alice = screen.getByRole('button', { name: 'Alice, ALPHA, drunk' });
    expect(within(screen.getByTestId('token-s1')).getByTitle('Drunk')).toBeTruthy();
    expect(within(screen.getByTestId('token-s1')).getByTestId('ability-card').textContent).toBe(
      'Alpha ability.',
    );
    expect(screen.getByRole('button', { name: 'Bob, dead, ghost vote' })).toBeTruthy();
    expect(screen.getByTitle('BETA: Beta global')).toBeTruthy();
    fireEvent.click(alice);
    expect(onSelect).toHaveBeenCalledWith('s1');
  });

  it('shows the script logo, hiding the title if asked', () => {
    const state = makeState();
    state.setup.script!.meta = {
      id: '_meta',
      name: 'Test Script',
      logo: 'https://example.com/logo.png',
      hideTitle: true,
    };
    const { rerender } = render(<TownSquare state={state} selfId="st" />);
    expect(screen.getByRole('img', { name: 'Test Script' }).getAttribute('src')).toBe(
      'https://example.com/logo.png',
    );
    expect(screen.queryByText('Test Script')).toBeNull();

    state.setup.script!.meta = { ...state.setup.script!.meta, hideTitle: false };
    rerender(<TownSquare state={{ ...state }} selfId="st" />);
    expect(screen.getByText('Test Script')).toBeTruthy();
  });

  it('moves the clock hand forward across the top seat', () => {
    const step = (2 * Math.PI) / 5;
    const last = 4 * step - Math.PI / 2;
    const first = -Math.PI / 2;
    expect(nearestAngle(first, last)).toBeCloseTo(last + step);
    expect(nearestAngle(first + step, last + step)).toBeCloseTo(last + 2 * step);
    expect(nearestAngle(last, first)).toBeCloseTo(first - step);
  });

  it('is read-only for players', () => {
    render(<TownSquare state={makeState()} selfId="b" />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByRole('group', { name: 'Bob, dead, ghost vote' })).toBeTruthy();
  });

  it('shows who is speaking, muted or talking privately', () => {
    const state = {
      ...makeState(),
      voice: voiceView(['st'], {
        channels: [
          { id: 'square', kind: 'square', memberIds: ['st', 'b'] },
          { id: 'storyteller', kind: 'storyteller', memberIds: ['a'] },
        ],
        mutedIds: ['b'],
      }),
    } satisfies RoomState;
    render(<TownSquare state={state} selfId="b" speakingIds={['a']} />);
    expect(
      screen.getByRole('group', { name: 'Alice, ALPHA, drunk, speaking, talking privately' }),
    ).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Bob, dead, ghost vote, muted' })).toBeTruthy();
  });
});

describe('SeatEditor', () => {
  function renderEditor() {
    const ok = () => Promise.resolve({ ok: true as const });
    const grimoire: GrimoireActions = {
      setAlive: vi.fn(ok),
      setStatus: vi.fn(ok),
      setAlignment: vi.fn(ok),
      addReminder: vi.fn(ok),
      removeReminder: vi.fn(ok),
      setGhostVote: vi.fn(ok),
      restoreGhostVotes: vi.fn(ok),
      setPendingDeath: vi.fn(ok),
    };
    const assignRole = vi.fn(ok);
    const onResult = vi.fn();
    render(
      <SeatEditor
        state={makeState()}
        seatId="s1"
        actions={{ grimoire, assignRole }}
        onResult={onResult}
      />,
    );
    return { grimoire, assignRole, onResult };
  }

  it('kills, marks and changes alignment', async () => {
    const { grimoire } = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Kill' }));
    await waitFor(() => expect(grimoire.setAlive).toHaveBeenCalledWith('s1', false));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Poisoned' }));
    await waitFor(() => expect(grimoire.setStatus).toHaveBeenCalledWith('s1', { poisoned: true }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Alignment' }), {
      target: { value: '' },
    });
    await waitFor(() => expect(grimoire.setAlignment).toHaveBeenCalledWith('s1', null));
  });

  it('adds reminders of characters in play, global ones and custom notes', async () => {
    const { grimoire } = renderEditor();
    const picker = screen.getByRole('combobox', { name: 'Reminder token' });
    const labels = within(picker)
      .getAllByRole('option')
      .map((o) => o.textContent);
    expect(labels).toEqual([
      'Choose a reminder…',
      'ALPHA: Alpha mark',
      'BETA: Beta global',
      'Custom note…',
    ]);

    fireEvent.change(picker, { target: { value: 'alpha|Alpha mark' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(grimoire.addReminder).toHaveBeenCalledWith('s1', 'alpha', 'Alpha mark'),
    );

    fireEvent.change(picker, { target: { value: '__custom__' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Custom reminder' }), {
      target: { value: ' Note ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(grimoire.addReminder).toHaveBeenCalledWith('s1', null, 'Note'));

    fireEvent.click(screen.getByRole('button', { name: 'Remove reminder Beta global' }));
    await waitFor(() => expect(grimoire.removeReminder).toHaveBeenCalledWith('s1', 'r1'));
  });

  it('marks a death at dawn at night only', async () => {
    const { grimoire } = renderEditor();
    expect(screen.queryByRole('checkbox', { name: 'Dies at dawn' })).toBeNull();
    cleanup();
    const ok = () => Promise.resolve({ ok: true as const });
    const state = makeState({}, { phase: 'night', nightNumber: 1 });
    state.setup.seats[0]!.diesAtDawn = true;
    render(
      <SeatEditor
        state={state}
        seatId="s1"
        actions={{ grimoire, assignRole: vi.fn(ok) }}
        onResult={vi.fn()}
      />,
    );
    const toggle = screen.getByRole('checkbox', { name: 'Dies at dawn' }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    await waitFor(() => expect(grimoire.setPendingDeath).toHaveBeenCalledWith('s1', false));

    cleanup();
    render(<TownSquare state={state} selfId="st" onSelectSeat={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Alice, ALPHA, dies at dawn, drunk' })).toBeTruthy();
    expect(within(screen.getByTestId('token-s1')).getByTestId('dies-at-dawn')).toBeTruthy();
  });
});

describe('player notes', () => {
  const noted = () =>
    makeState({
      seats: [
        {
          id: 's1',
          playerId: 'a',
          roleId: 'alpha',
          alive: true,
          ghostVoteUsed: false,
          reminders: [],
        },
        {
          id: 's2',
          playerId: 'b',
          alive: true,
          ghostVoteUsed: false,
          reminders: [],
          note: { roleId: 'beta', reminders: [{ id: 'n1', roleId: null, text: 'Liar?' }] },
        },
      ],
    });

  it('shows a guessed character and own reminders as notes', () => {
    render(<TownSquare state={noted()} selfId="a" />);
    expect(screen.getByRole('group', { name: 'Bob, your guess: BETA, 1 note' })).toBeTruthy();
    expect(screen.getByTestId('token-s2').querySelector('[data-note]')?.textContent).toBe('BETA');
    expect(screen.getByTitle('Your note – Liar?')).toBeTruthy();
  });

  it('edits the guess and reminders of a seat', async () => {
    const ok = () => Promise.resolve({ ok: true as const });
    const actions: NoteActions = {
      setRole: vi.fn(ok),
      addReminder: vi.fn(ok),
      removeReminder: vi.fn(ok),
    };
    render(<SeatNotes state={noted()} seatId="s2" actions={actions} onResult={vi.fn()} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'Suspected character' }), {
      target: { value: '' },
    });
    await waitFor(() => expect(actions.setRole).toHaveBeenCalledWith('s2', null));

    const picker = screen.getByRole('combobox', { name: 'Note' });
    fireEvent.change(picker, { target: { value: 'alpha|Alpha mark' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(actions.addReminder).toHaveBeenCalledWith('s2', 'alpha', 'Alpha mark'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove note Liar?' }));
    await waitFor(() => expect(actions.removeReminder).toHaveBeenCalledWith('s2', 'n1'));
  });
});

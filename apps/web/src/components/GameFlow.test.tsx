import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AckResponse, NominationView, ResolvedRole, RoomState } from '@townsquare/shared';
import type { GameActions } from '../lib/useRoomConnection.js';
import { gameView, voiceView } from '../test/fixtures.js';
import { DayPanel } from './DayPanel.js';
import { GamePanel, NightOrderPanel } from './GamePanel.js';
import { InfoComposer, InfoInbox } from './InfoPanel.js';
import { SpeakQueue } from './SpeakQueue.js';
import { TownSquare } from './TownSquare.js';

afterEach(cleanup);

const ok = (): Promise<AckResponse> => Promise.resolve({ ok: true });

function gameActions(): GameActions {
  return {
    start: vi.fn(ok),
    advance: vi.fn(ok),
    end: vi.fn(ok),
    reset: vi.fn(ok),
    sendInfo: vi.fn(ok),
    distributeRoles: vi.fn(ok),
    nominate: vi.fn(ok),
    cancelNomination: vi.fn(ok),
    startVote: vi.fn(ok),
    setMultiplier: vi.fn(ok),
    setHand: vi.fn(ok),
    execute: vi.fn(ok),
    setSpeakHand: vi.fn(ok),
    clearSpeakQueue: vi.fn(ok),
  };
}

const role = (id: string, team: ResolvedRole['team'], extra: Partial<ResolvedRole> = {}) =>
  ({ id, name: id.toUpperCase(), team, ability: '', source: 'demo', ...extra }) as ResolvedRole;

const roles = [
  role('alpha', 'townsfolk', { special: [{ type: 'ability', name: 'ghost-votes' }] }),
  role('beta', 'demon', { special: [{ type: 'vote', name: 'hidden' }] }),
];

function makeState(game: Partial<RoomState['game']> = {}): RoomState {
  return {
    code: 'ABC234',
    storytellerId: 'st',
    maxPlayers: 20,
    participants: [
      { id: 'st', name: 'Story', role: 'storyteller', connected: true },
      { id: 'a', name: 'Alice', role: 'player', connected: true },
      { id: 'b', name: 'Bob', role: 'player', connected: true },
      { id: 'c', name: 'Cara', role: 'player', connected: true },
    ],
    setup: {
      script: {
        meta: { id: '_meta', name: 'Test Script' },
        roles,
        jinxes: [],
        nightOrder: {
          firstNight: [{ id: 'beta', name: 'BETA', kind: 'role', reminder: 'Wake the *Demon*' }],
          otherNight: [],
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
        {
          id: 's2',
          playerId: 'b',
          roleId: 'beta',
          alive: true,
          ghostVoteUsed: false,
          reminders: [],
        },
        { id: 's3', playerId: 'c', alive: false, ghostVoteUsed: false, reminders: [] },
      ],
      tokens: [],
      distribution: null,
    },
    game: gameView(game),
    voice: voiceView(),
  };
}

const nomination = (overrides: Partial<NominationView> = {}): NominationView => ({
  id: 'n1',
  nominatorSeatId: 's1',
  nomineeSeatId: 's2',
  status: 'pending',
  hidden: false,
  order: [],
  clockIndex: 0,
  secondsPerSeat: 2,
  hands: {},
  multipliers: {},
  votesNeeded: 1,
  ...overrides,
});

const day = (overrides: Partial<RoomState['game']> = {}) =>
  makeState({
    phase: 'day',
    nightNumber: 1,
    dayNumber: 1,
    voteThreshold: 1,
    votesNeeded: 1,
    ...overrides,
  });

describe('GamePanel', () => {
  it('lists who dies at dawn during the night', () => {
    const state = makeState({ phase: 'night', nightNumber: 1 });
    state.setup.seats[1]!.diesAtDawn = true;
    const props = { actions: { game: gameActions(), restoreGhostVotes: vi.fn(ok) } };
    render(<GamePanel state={state} {...props} onResult={vi.fn()} />);
    expect(screen.getByTestId('dawn-deaths').textContent).toBe('Dies at dawn: Bob');
  });
  it('starts, advances and ends the game', async () => {
    const actions = gameActions();
    const restoreGhostVotes = vi.fn(ok);
    const props = { actions: { game: actions, restoreGhostVotes }, onResult: vi.fn() };
    const { rerender } = render(<GamePanel state={makeState()} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start game' }));
    await waitFor(() => expect(actions.start).toHaveBeenCalled());

    rerender(<GamePanel state={makeState({ phase: 'night', nightNumber: 1 })} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start day 1' }));
    await waitFor(() => expect(actions.advance).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Return all ghost votes' }));
    await waitFor(() => expect(restoreGhostVotes).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText('Winner'), { target: { value: 'evil' } });
    fireEvent.click(screen.getByRole('button', { name: 'End game' }));
    await waitFor(() => expect(actions.end).toHaveBeenCalledWith('evil'));

    rerender(<GamePanel state={makeState({ phase: 'ended', winner: 'evil' })} {...props} />);
    expect(screen.getByText(/evil wins/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    await waitFor(() => expect(actions.reset).toHaveBeenCalled());
  });
});

describe('NightOrderPanel', () => {
  it('lists the characters that wake tonight with their holders', () => {
    render(<NightOrderPanel state={makeState({ phase: 'night', nightNumber: 1 })} />);
    const panel = screen.getByRole('region', { name: 'Night order' });
    expect(within(panel).getByText('BETA')).toBeTruthy();
    expect(within(panel).getByText(/Bob/)).toBeTruthy();
    const box = within(panel).getByRole('checkbox', { name: 'Done: BETA' });
    fireEvent.click(box);
    expect((box as HTMLInputElement).checked).toBe(true);
  });
});

describe('DayPanel', () => {
  it('lets a player nominate as themselves', async () => {
    const actions = gameActions();
    render(<DayPanel state={day()} selfId="a" actions={actions} onResult={vi.fn()} />);
    expect(screen.queryByLabelText('Nominator')).toBeNull();
    fireEvent.change(screen.getByLabelText('Nominee'), { target: { value: 's2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Nominate' }));
    await waitFor(() => expect(actions.nominate).toHaveBeenCalledWith('s2', undefined));
  });

  it('tells dead players they cannot nominate', () => {
    render(<DayPanel state={day()} selfId="c" actions={gameActions()} onResult={vi.fn()} />);
    expect(screen.getByText('Dead players cannot nominate.')).toBeTruthy();
  });

  it('marks who has already nominated in the storyteller nominator list', () => {
    const state = day({ nominations: [nomination({ status: 'closed', tally: 0 })] });
    render(<DayPanel state={state} selfId="st" actions={gameActions()} onResult={vi.fn()} />);
    const options = within(screen.getByLabelText('Nominator')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toContain('Alice (has nominated)');
    expect(options.map((o) => o.textContent)).toContain('Bob');
  });

  it('points players to the town square to vote', () => {
    const state = day({ nominations: [nomination()] });
    render(<DayPanel state={state} selfId="c" actions={gameActions()} onResult={vi.fn()} />);
    expect(screen.getByText('Alice nominates Bob')).toBeTruthy();
    expect(screen.getByText('Raise your hand on the town square.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Raise hand/ })).toBeNull();
  });

  it('lets the storyteller start a hidden vote and execute', async () => {
    const actions = gameActions();
    const state = day({
      nominations: [nomination()],
      block: { seatId: 's2', votes: 2 },
      votesNeeded: 3,
    });
    render(<DayPanel state={state} selfId="st" actions={actions} onResult={vi.fn()} />);
    expect(screen.getByText(/3 votes needed to put a player on the block/)).toBeTruthy();
    expect(screen.getByTestId('block').textContent).toBe('On the block: Bob (2 votes)');

    const hidden = screen.getByRole('checkbox', { name: 'Hidden vote' });
    expect((hidden as HTMLInputElement).checked).toBe(false);
    fireEvent.click(hidden);
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start vote' }));
    await waitFor(() =>
      expect(actions.startVote).toHaveBeenCalledWith('n1', { hidden: true, secondsPerSeat: 3 }),
    );

    const hands = screen.getByRole('list', { name: 'Hands' });
    fireEvent.click(within(hands).getByRole('button', { name: /Cara/ }));
    await waitFor(() => expect(actions.setHand).toHaveBeenCalledWith(true, 's3'));
    // No execution while a nomination is open.
    expect(screen.queryByLabelText('Execute')).toBeNull();
  });

  it('lets the storyteller execute once no nomination is open', async () => {
    const actions = gameActions();
    const state = day({
      nominations: [{ ...nomination(), status: 'closed', tally: 2 }],
      block: { seatId: 's2', votes: 2 },
      votesNeeded: 3,
    });
    render(<DayPanel state={state} selfId="st" actions={actions} onResult={vi.fn()} />);
    expect((screen.getByLabelText('Execute') as HTMLSelectElement).value).toBe('s2');
    fireEvent.click(screen.getByRole('button', { name: 'Execute' }));
    await waitFor(() => expect(actions.execute).toHaveBeenCalledWith('s2'));
  });

  it('shows the execution result', () => {
    render(
      <DayPanel
        state={day({ execution: 's2' })}
        selfId="a"
        actions={gameActions()}
        onResult={vi.fn()}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('Bob was executed.');
    expect(screen.queryByRole('button', { name: 'Nominate' })).toBeNull();
  });
});

describe('Vote overlay', () => {
  it('lets a player raise their hand on the town square', async () => {
    const setHand = vi.fn(ok);
    const onResult = vi.fn();
    const state = day({ nominations: [nomination()] });
    render(<TownSquare state={state} selfId="c" onSetHand={setHand} onResult={onResult} />);
    const vote = screen.getByRole('region', { name: 'Vote' });
    expect(within(vote).getByText('Alice → Bob')).toBeTruthy();
    expect(within(vote).getByRole('status').textContent).toBe('Waiting for the vote to start');
    fireEvent.click(within(vote).getByRole('button', { name: /ghost vote/ }));
    await waitFor(() => expect(setHand).toHaveBeenCalledWith(true));
    expect(onResult).toHaveBeenCalledWith({ ok: true });
  });

  it('shows the clock hand, tally and locked hands while voting', () => {
    const state = day({
      nominations: [
        nomination({
          status: 'voting',
          order: ['s3', 's1', 's2'],
          clockIndex: 1,
          hands: { s3: true },
          tally: 1,
          votesNeeded: 3,
        }),
      ],
    });
    render(<TownSquare state={state} selfId="c" onSetHand={vi.fn(ok)} />);
    const vote = screen.getByRole('region', { name: 'Vote' });
    expect(within(vote).getByRole('status').textContent).toBe('Clock hand: Alice');
    expect(within(vote).getByTestId('vote-tally').textContent).toBe('1 / 3 votes');
    expect(within(vote).getByRole('button', { name: /You voted/ })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByTestId('clock-hand')).toBeTruthy();
    expect(screen.getByTestId('nominator-hand')).toBeTruthy();
    expect(screen.getByRole('group', { name: /Cara.*hand raised/ })).toBeTruthy();
  });

  it('shows the last vote without controls and nothing outside the day', () => {
    const closed = nomination({ status: 'closed', tally: 2 });
    const { rerender } = render(
      <TownSquare state={day({ nominations: [closed] })} selfId="c" onSetHand={vi.fn(ok)} />,
    );
    const vote = screen.getByRole('region', { name: 'Vote' });
    expect(within(vote).getByText('Last vote')).toBeTruthy();
    expect(within(vote).queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('clock-hand')).toBeNull();
    expect(screen.getByTestId('nominator-hand')).toBeTruthy();

    rerender(
      <TownSquare
        state={makeState({ phase: 'night', nightNumber: 2, nominations: [closed] })}
        selfId="c"
      />,
    );
    expect(screen.queryByRole('region', { name: 'Vote' })).toBeNull();
  });

  it('lowers all hands and marks the block after a vote', () => {
    const closed = nomination({ status: 'closed', hands: { s3: true }, tally: 1 });
    render(
      <TownSquare
        state={day({ nominations: [closed], block: { seatId: 's2', votes: 1 } })}
        selfId="c"
      />,
    );
    expect(screen.queryByRole('group', { name: /hand raised/ })).toBeNull();
    expect(screen.getByRole('group', { name: /Bob.*on the block/ })).toBeTruthy();
    expect(screen.getAllByTestId('on-the-block')).toHaveLength(1);
  });

  it('has no hand button for the storyteller', () => {
    const state = day({ nominations: [nomination()] });
    render(<TownSquare state={state} selfId="st" onSelectSeat={vi.fn()} />);
    expect(screen.getByTestId('clock-hand')).toBeTruthy();
    expect(screen.getByTestId('nominator-hand')).toBeTruthy();
    const vote = screen.getByRole('region', { name: 'Vote' });
    expect(within(vote).queryByRole('button')).toBeNull();
  });
});

describe('Seat menu', () => {
  it('opens actions for a seat and closes after choosing one or on Escape', () => {
    const request = vi.fn();
    render(
      <TownSquare
        state={day()}
        selfId="c"
        seatMenu={(seat) =>
          seat.playerId === 'c'
            ? []
            : [
                { label: 'Request private call', onClick: () => request(seat.playerId) },
                { label: 'Unavailable', disabled: true },
              ]
        }
      />,
    );
    expect(screen.queryByRole('button', { name: /^Cara/ })).toBeNull();

    const bob = screen.getByRole('button', { name: /^Bob/ });
    fireEvent.click(bob);
    const menu = screen.getByRole('menu', { name: 'Actions for Bob' });
    expect(within(menu).getByRole('menuitem', { name: 'Unavailable' })).toHaveProperty(
      'disabled',
      true,
    );
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Request private call' }));
    expect(request).toHaveBeenCalledWith('b');
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Alice/ }));
    expect(screen.getByRole('menu', { name: 'Actions for Alice' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens the menu from the video above a seat as well', () => {
    render(
      <TownSquare
        state={day()}
        selfId="c"
        seatVideo={(id) => <span>Video {id}</span>}
        seatMenu={() => [{ label: 'Request private call', onClick: vi.fn() }]}
      />,
    );
    fireEvent.click(screen.getByText('Video b'));
    expect(screen.getByRole('menu', { name: 'Actions for Bob' })).toBeTruthy();
  });
});

describe('InfoComposer and InfoInbox', () => {
  it('sends a character with an alignment to a player', async () => {
    const actions = gameActions();
    render(
      <InfoComposer
        state={makeState({ phase: 'night', nightNumber: 1 })}
        sendInfo={actions.sendInfo}
        onResult={vi.fn()}
      />,
    );
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('Recipient'), { target: { value: 'a' } });
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'role' } });
    fireEvent.change(screen.getByLabelText('Add character'), { target: { value: 'beta' } });
    fireEvent.change(screen.getByLabelText('Shown alignment'), { target: { value: 'evil' } });
    fireEvent.click(send);
    await waitFor(() =>
      expect(actions.sendInfo).toHaveBeenCalledWith({
        playerIds: ['a'],
        kind: 'role',
        roleIds: ['beta'],
        alignment: 'evil',
      }),
    );
  });

  it('shows received messages newest first, including a grimoire', () => {
    const state = makeState({
      phase: 'night',
      nightNumber: 2,
      info: [
        {
          id: 'm1',
          playerId: 'a',
          sentAt: 1,
          phase: 'night',
          round: 1,
          kind: 'text',
          text: 'Hello there',
          seatIds: ['s2'],
        },
        {
          id: 'm2',
          playerId: 'a',
          sentAt: 2,
          phase: 'night',
          round: 2,
          kind: 'grimoire',
          grimoire: {
            seats: [
              {
                id: 's2',
                playerId: 'b',
                roleId: 'beta',
                alive: true,
                ghostVoteUsed: false,
                reminders: [],
              },
            ],
            tokenIds: [],
          },
        },
      ],
    });
    render(<InfoInbox state={state} />);
    const items = within(screen.getByRole('region', { name: 'From the storyteller' })).getAllByRole(
      'listitem',
    );
    expect(within(items[0]!).getByLabelText('Grimoire snapshot').textContent).toContain('BETA');
    expect(items.at(-1)?.textContent).toContain('Hello there');
    expect(items.at(-1)?.textContent).toContain('👉 Bob');
  });
});

describe('asking to speak', () => {
  it('shows each raised hand with its place in line', () => {
    render(<TownSquare state={makeState({ speakQueue: ['b', 'a'] })} selfId="c" />);
    expect(screen.getByRole('group', { name: /^Bob, .*asking to speak \(1\)$/ })).toBeTruthy();
    expect(screen.getByRole('group', { name: /^Alice, .*asking to speak \(2\)$/ })).toBeTruthy();
    expect(screen.getAllByTestId('speak-hand').map((b) => b.textContent)).toEqual(['2', '1']);
  });

  it('lets the storyteller lower hands', async () => {
    const actions = gameActions();
    const state = makeState({ speakQueue: ['b', 'a'] });
    const { rerender } = render(
      <SpeakQueue state={state} selfId="st" actions={actions} onResult={vi.fn()} />,
    );
    const list = screen.getByRole('region', { name: 'Asking to speak' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['1.Bob×', '2.Alice×']);
    fireEvent.click(screen.getByRole('button', { name: "Lower Bob's hand" }));
    await waitFor(() => expect(actions.setSpeakHand).toHaveBeenCalledWith(false, 'b'));
    fireEvent.click(screen.getByRole('button', { name: 'Lower all' }));
    await waitFor(() => expect(actions.clearSpeakQueue).toHaveBeenCalled());

    rerender(<SpeakQueue state={state} selfId="a" actions={actions} onResult={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Lower/ })).toBeNull();
    expect(screen.getByText('Alice (you)')).toBeTruthy();
  });
});

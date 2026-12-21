import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomState, SessionInfo } from '@townsquare/shared';
import { App } from './App.js';
import { gameView, voiceView } from './test/fixtures.js';

const { sockets, FakeSocket } = vi.hoisted(() => {
  type Handler = (...args: unknown[]) => void;
  class FakeSocket {
    connected = true;
    handlers = new Map<string, Handler[]>();
    emitted: { event: string; args: unknown[] }[] = [];
    constructor(readonly options: unknown) {}
    on(event: string, handler: Handler) {
      this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
      return this;
    }
    removeAllListeners() {
      this.handlers.clear();
      return this;
    }
    disconnect() {
      this.connected = false;
      return this;
    }
    emit(event: string, ...args: unknown[]) {
      this.emitted.push({ event, args });
      const ack = args.at(-1);
      if (typeof ack === 'function') ack({ ok: true });
      return this;
    }
    /** Simulates an event sent by the server. */
    receive(event: string, ...args: unknown[]) {
      for (const handler of this.handlers.get(event) ?? []) handler(...args);
    }
  }
  return { sockets: [] as FakeSocket[], FakeSocket };
});

vi.mock('socket.io-client', () => ({
  io: (options: unknown) => {
    const socket = new FakeSocket(options);
    sockets.push(socket);
    return socket;
  },
}));

const session: SessionInfo = { roomCode: 'ABC234', playerId: 'p1', sessionToken: 'tok' };
const roomState: RoomState = {
  code: 'ABC234',
  storytellerId: 'st',
  maxPlayers: 20,
  participants: [
    { id: 'st', name: 'Story', role: 'storyteller', connected: true },
    { id: 'p1', name: 'Alice', role: 'player', connected: true },
  ],
  setup: { script: null, seats: [], tokens: [], distribution: null },
  game: gameView(),
  voice: voiceView(),
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function mockFetch(routes: Record<string, () => Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input)}`;
    const route = routes[key];
    if (route) return route();
    if (key === 'GET /api/health') return json({ status: 'ok', name: 'x', version: '9.9.9' });
    return json({ error: { code: 'NOT_FOUND', message: 'Not Found' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const latestSocket = () => sockets.at(-1)!;

beforeEach(() => {
  localStorage.clear();
  sockets.length = 0;
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('App', () => {
  it('shows the server version when the health check succeeds', async () => {
    mockFetch({});
    render(<App />);
    expect(await screen.findByText('Server online (v9.9.9)')).toBeTruthy();
  });

  it('shows an error when the server is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    render(<App />);
    expect(await screen.findByText('Server unreachable')).toBeTruthy();
  });

  it('creates a room and connects as storyteller', async () => {
    mockFetch({ 'POST /api/rooms': () => json({ ...session, playerId: 'st' }, 201) });
    render(<App />);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Story' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create room' }));

    await screen.findByText('Connecting…');
    expect(window.location.pathname).toBe('/room/ABC234');
    expect(latestSocket().options).toEqual({ auth: { sessionToken: 'tok' } });

    act(() => latestSocket().receive('room:state', roomState));
    fireEvent.click(screen.getByRole('button', { name: 'Players' }));
    expect(screen.getByTestId('room-code').textContent).toBe('ABC234');
    expect(screen.getByRole('button', { name: 'Close room' })).toBeTruthy();
  });

  it('validates the name before creating a room', async () => {
    const fetchMock = mockFetch({});
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Create room' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Name is required');
    expect(fetchMock).not.toHaveBeenCalledWith('/api/rooms', expect.anything());
  });

  it('navigates to a room from the join form', async () => {
    mockFetch({
      'GET /api/rooms/ABC234': () => json({ code: 'ABC234', playerCount: 1, maxPlayers: 20 }),
    });
    render(<App />);
    fireEvent.change(screen.getByLabelText('Room code'), { target: { value: 'abc234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join room' }));
    expect(await screen.findByText('Join room ABC234')).toBeTruthy();
    expect(window.location.pathname).toBe('/room/ABC234');
  });

  it('joins via link, then handles being kicked', async () => {
    window.history.replaceState(null, '', '/room/abc234');
    mockFetch({
      'GET /api/rooms/ABC234': () => json({ code: 'ABC234', playerCount: 0, maxPlayers: 20 }),
      'POST /api/rooms/ABC234/join': () => json(session, 201),
    });
    render(<App />);
    expect(await screen.findByText('0 / 20 players')).toBeTruthy();
    expect(window.location.pathname).toBe('/room/ABC234');

    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    await screen.findByText('Connecting…');
    expect(JSON.parse(localStorage.getItem('tse:session:ABC234')!)).toEqual(session);

    act(() => latestSocket().receive('room:state', roomState));
    fireEvent.click(screen.getByRole('button', { name: 'Players' }));
    expect(screen.getByText('(you)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();

    act(() => latestSocket().receive('session:ended', { reason: 'kicked' }));
    expect(screen.getByText(/removed from the room/)).toBeTruthy();
    expect(localStorage.getItem('tse:session:ABC234')).toBeNull();
  });

  it('reconnects with a stored session', () => {
    localStorage.setItem('tse:session:ABC234', JSON.stringify(session));
    window.history.replaceState(null, '', '/room/ABC234');
    mockFetch({});
    render(<App />);
    expect(latestSocket().options).toEqual({ auth: { sessionToken: 'tok' } });
    act(() => latestSocket().receive('room:state', roomState));
    fireEvent.click(screen.getByRole('button', { name: 'Players' }));
    expect(screen.getByText('(you)')).toBeTruthy();
  });

  it('drops an invalid stored session', () => {
    localStorage.setItem('tse:session:ABC234', JSON.stringify(session));
    window.history.replaceState(null, '', '/room/ABC234');
    mockFetch({});
    render(<App />);
    act(() => latestSocket().receive('connect_error', new Error('INVALID_SESSION')));
    expect(screen.getByText(/session is no longer valid/)).toBeTruthy();
    expect(localStorage.getItem('tse:session:ABC234')).toBeNull();
  });

  it('shows an error for unknown rooms', async () => {
    window.history.replaceState(null, '', '/room/ZZZZZZ');
    mockFetch({
      'GET /api/rooms/ZZZZZZ': () =>
        json({ error: { code: 'ROOM_NOT_FOUND', message: 'Room not found' } }, 404),
    });
    render(<App />);
    expect(await screen.findByText('Room ZZZZZZ does not exist.')).toBeTruthy();
  });

  it('shows chat history and live messages, and sends messages', () => {
    localStorage.setItem('tse:session:ABC234', JSON.stringify(session));
    window.history.replaceState(null, '', '/room/ABC234');
    mockFetch({});
    render(<App />);
    const seated: RoomState = {
      ...roomState,
      setup: {
        ...roomState.setup,
        seats: [{ id: 's1', playerId: 'p1', alive: true, ghostVoteUsed: false, reminders: [] }],
      },
    };
    const message = (id: string, text: string) => ({
      id,
      channel: 'public',
      senderId: 'st',
      senderName: 'Story',
      text,
      sentAt: 0,
      phase: 'setup',
      round: 0,
    });
    act(() => {
      latestSocket().receive('chat:history', [message('m1', 'Old')]);
      latestSocket().receive('room:state', seated);
    });
    expect(screen.getByText('Old')).toBeTruthy();
    act(() => {
      latestSocket().receive('chat:message', message('m2', 'New'));
      latestSocket().receive('chat:message', message('m2', 'New'));
    });
    expect(screen.getAllByText('New')).toHaveLength(1);
    // The chat lives in a side drawer, whose tab counts what arrived while it was closed.
    fireEvent.click(screen.getByRole('tab', { name: 'Chat, 1 unread messages' }));
    expect(screen.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected')).toBe('true');
    // A reconnect replaces the history.
    act(() => latestSocket().receive('chat:history', [message('m3', 'Fresh')]));
    expect(screen.queryByText('Old')).toBeNull();

    fireEvent.change(screen.getByLabelText('Message the town'), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(latestSocket().emitted.at(-1)).toMatchObject({
      event: 'chat:send',
      args: [{ text: 'Hi' }, expect.any(Function)],
    });
  });

  it('raises the hand to speak, and votes with Space during a nomination', () => {
    localStorage.setItem('tse:session:ABC234', JSON.stringify(session));
    window.history.replaceState(null, '', '/room/ABC234');
    mockFetch({});
    render(<App />);
    const seats = [{ id: 's1', playerId: 'p1', alive: true, ghostVoteUsed: false, reminders: [] }];
    const seated: RoomState = { ...roomState, setup: { ...roomState.setup, seats } };
    act(() => latestSocket().receive('room:state', seated));
    const events = () => latestSocket().emitted.map((e) => [e.event, e.args[0]]);

    fireEvent.click(screen.getByRole('button', { name: 'Raise your hand to speak (Space)' }));
    expect(events().at(-1)).toEqual(['speak:setHand', { raised: true }]);
    act(() =>
      latestSocket().receive('room:state', { ...seated, game: gameView({ speakQueue: ['p1'] }) }),
    );
    expect(
      screen.getByRole('button', { name: 'Lower your hand' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.keyDown(window, { code: 'Space' });
    expect(events().at(-1)).toEqual(['speak:setHand', { raised: false }]);

    const nomination = {
      id: 'n1',
      nominatorSeatId: 's1',
      nomineeSeatId: 's1',
      status: 'pending' as const,
      hidden: false,
      order: [],
      clockIndex: 0,
      secondsPerSeat: 2,
      hands: { s1: true },
      multipliers: {},
      votesNeeded: 1,
    };
    const day = gameView({ phase: 'day', dayNumber: 1, nightNumber: 1, nominations: [nomination] });
    act(() => latestSocket().receive('room:state', { ...seated, game: day }));
    fireEvent.keyDown(window, { code: 'Space' });
    expect(events().at(-1)).toEqual(['vote:setHand', { raised: false }]);
  });

  it('leaves the room', async () => {
    localStorage.setItem('tse:session:ABC234', JSON.stringify(session));
    window.history.replaceState(null, '', '/room/ABC234');
    mockFetch({});
    render(<App />);
    act(() => latestSocket().receive('room:state', roomState));
    fireEvent.click(screen.getByRole('button', { name: 'Players' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));
    expect(latestSocket().emitted.map((e) => e.event)).toEqual(['room:leave']);
    act(() => latestSocket().receive('session:ended', { reason: 'left' }));
    expect(await screen.findByText('You left the room.')).toBeTruthy();
  });
});

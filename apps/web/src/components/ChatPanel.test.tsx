import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AckResponse, ChatMessage, RoomState } from '@townsquare/shared';
import { gameView, voiceView } from '../test/fixtures.js';
import { ChatPanel, chatCounts, groupConversations } from './ChatPanel.js';

afterEach(cleanup);

const state: RoomState = {
  code: 'ABC234',
  storytellerId: 'st',
  maxPlayers: 20,
  participants: [
    { id: 'st', name: 'Story', role: 'storyteller', connected: true },
    { id: 'a', name: 'Alice', role: 'player', connected: true },
    { id: 'b', name: 'Bob', role: 'player', connected: true },
    { id: 'c', name: 'Cara', role: 'player', connected: true },
  ],
  setup: { script: null, seats: [], tokens: [], distribution: null },
  game: gameView({ phase: 'day', dayNumber: 2, nightNumber: 2 }),
  voice: voiceView(),
};

let nextId = 0;
const names: Record<string, string> = { st: 'Story', a: 'Alice', b: 'Bob', c: 'Cara', x: 'Xena' };
function msg(senderId: string, text: string, recipientId?: string): ChatMessage {
  return {
    id: `m${nextId++}`,
    channel: recipientId ? 'whisper' : 'public',
    senderId,
    senderName: names[senderId]!,
    ...(recipientId && { recipientId, recipientName: names[recipientId] }),
    text,
    sentAt: 0,
    phase: 'day',
    round: 2,
  };
}

const ok = (): Promise<AckResponse> => Promise.resolve({ ok: true });

const messages = () => screen.getByRole('list', { name: /^Messages/ });
const tab = (name: RegExp) => screen.getByRole('tab', { name });

describe('chatCounts', () => {
  it('counts whispers to the viewer separately and ignores own messages', () => {
    const seenByAlice = [msg('a', 'hi'), msg('b', 'psst', 'a'), msg('a', 'ok', 'b')];
    expect(chatCounts(seenByAlice, 'a')).toEqual({ whispers: 1, other: 0 });
    expect(chatCounts([...seenByAlice, msg('b', '?', 'c')], 'st')).toEqual({
      whispers: 0,
      other: 4,
    });
  });
});

describe('groupConversations', () => {
  it('puts the town first and groups whispers by pair', () => {
    const list = groupConversations([
      msg('a', 'hi'),
      msg('a', '1', 'b'),
      msg('b', '2', 'a'),
      msg('c', '3', 'st'),
    ]);
    expect(list.map((c) => [c.key, c.messages.map((m) => m.text)])).toEqual([
      ['town', ['hi']],
      ['a|b', ['1', '2']],
      ['c|st', ['3']],
    ]);
  });
});

describe('ChatPanel', () => {
  it('posts to the town chat', async () => {
    const send = vi.fn(ok);
    render(<ChatPanel state={state} selfId="a" messages={[msg('b', 'Morning!')]} send={send} />);
    expect(within(messages()).getByText('Morning!')).toBeTruthy();
    expect(within(messages()).getByText(/Day 2/)).toBeTruthy();

    const input = screen.getByLabelText('Message the town');
    fireEvent.change(input, { target: { value: '  Hello  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(send).toHaveBeenCalledWith('Hello', undefined);
    await waitFor(() => expect((input as HTMLInputElement).value).toBe(''));
  });

  it('starts a whisper and shows that the storyteller can read it', () => {
    const send = vi.fn(ok);
    render(<ChatPanel state={state} selfId="a" messages={[]} send={send} />);
    fireEvent.change(screen.getByLabelText('Whisper to'), { target: { value: 'b' } });
    expect(tab(/^Bob/).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/storyteller can read whispers/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Whisper to Bob'), { target: { value: 'psst' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(send).toHaveBeenCalledWith('psst', 'b');
  });

  it('counts unread messages of other conversations', () => {
    const { rerender } = render(
      <ChatPanel state={state} selfId="a" messages={[msg('b', 'one', 'a')]} send={ok} />,
    );
    expect(tab(/^Bob/).textContent).toBe('Bob1');
    fireEvent.click(tab(/^Bob/));
    expect(within(messages()).getByText('one')).toBeTruthy();
    fireEvent.click(tab(/^Town/));
    expect(tab(/^Bob/).textContent).toBe('Bob');

    rerender(
      <ChatPanel
        state={state}
        selfId="a"
        messages={[msg('b', 'one', 'a'), msg('b', 'two', 'a')]}
        send={ok}
      />,
    );
    expect(tab(/^Bob/).textContent).toBe('Bob1');
  });

  it('lets the storyteller read whispers between players without writing into them', () => {
    const send = vi.fn(ok);
    render(
      <ChatPanel
        state={state}
        selfId="st"
        messages={[msg('a', 'secret', 'b'), msg('c', 'help', 'st')]}
        send={send}
      />,
    );
    fireEvent.click(tab(/Alice ↔ Bob/));
    expect(within(messages()).getByText('secret')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();

    fireEvent.click(tab(/^Cara/));
    fireEvent.change(screen.getByLabelText('Whisper to Cara'), { target: { value: 'ok' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(send).toHaveBeenCalledWith('ok', 'c');
  });

  it('keeps conversations with players who left readable but closed', () => {
    render(<ChatPanel state={state} selfId="a" messages={[msg('x', 'bye', 'a')]} send={ok} />);
    fireEvent.click(tab(/^Xena/));
    expect(within(messages()).getByText('bye')).toBeTruthy();
    expect(screen.getByText('Xena has left the room.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('shows errors from the server', async () => {
    const send = vi.fn((): Promise<AckResponse> =>
      Promise.resolve({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Too long' } }),
    );
    render(<ChatPanel state={state} selfId="a" messages={[]} send={send} />);
    fireEvent.change(screen.getByLabelText('Message the town'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Too long');
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { AckResponse, RoomState, VoiceView } from '@townsquare/shared';
import { gameView, voiceView } from '../test/fixtures.js';
import { privateCallMenu } from './privateCallMenu.js';

const ok = (): Promise<AckResponse> => Promise.resolve({ ok: true });

function state(voice: Partial<VoiceView> = {}, phase: 'day' | 'night' = 'day'): RoomState {
  return {
    code: 'ABC234',
    storytellerId: 'st',
    maxPlayers: 20,
    participants: [
      { id: 'st', name: 'Story', role: 'storyteller', connected: true },
      { id: 'a', name: 'Alice', role: 'player', connected: true },
      { id: 'b', name: 'Bob', role: 'player', connected: true },
    ],
    setup: { script: null, seats: [], tokens: [], distribution: null },
    game: gameView({ phase, dayNumber: 1, nightNumber: 1 }),
    voice: voiceView(['st', 'a', 'b'], voice),
  };
}

const voice = () => ({ invite: vi.fn(ok), respondInvite: vi.fn(ok), cancelInvite: vi.fn(ok) });
const labels = (items: { label: string; disabled?: boolean }[]) =>
  items.map((i) => (i.disabled ? `(${i.label})` : i.label));

describe('privateCallMenu', () => {
  it('requests a private call with another player', async () => {
    const actions = voice();
    const onResult = vi.fn();
    const items = privateCallMenu(state(), 'a', 'b', actions, onResult);
    expect(labels(items)).toEqual(['Request private call']);
    items[0]!.onClick!();
    expect(actions.invite).toHaveBeenCalledWith(['b']);
    await vi.waitFor(() => expect(onResult).toHaveBeenCalledWith({ ok: true }));
  });

  it('offers nothing on your own seat', () => {
    expect(privateCallMenu(state(), 'a', 'a', voice(), vi.fn())).toEqual([]);
    expect(
      labels(privateCallMenu(state({ available: false }), 'a', 'b', voice(), vi.fn())),
    ).toEqual(['(Voice is not available)']);
  });

  it('answers or cancels pending requests', () => {
    const actions = voice();
    const incoming = state({ invites: [{ id: 'i1', fromId: 'b', toId: 'a' }] });
    const items = privateCallMenu(incoming, 'a', 'b', actions, vi.fn());
    expect(labels(items)).toEqual(['Accept private call', 'Decline private call']);
    items[1]!.onClick!();
    expect(actions.respondInvite).toHaveBeenCalledWith('i1', false);

    const outgoing = state({ invites: [{ id: 'i2', fromId: 'a', toId: 'b' }] });
    const cancel = privateCallMenu(outgoing, 'a', 'b', actions, vi.fn());
    expect(labels(cancel)).toEqual(['Cancel private call request']);
    cancel[0]!.onClick!();
    expect(actions.cancelInvite).toHaveBeenCalledWith('i2');
  });

  it('invites into your own private call and joins others', () => {
    const actions = voice();
    const inCall = (memberIds: string[], extra: Partial<VoiceView> = {}) =>
      state({
        channels: [
          { id: 'square', kind: 'square', memberIds: [] },
          { id: 'call-1', kind: 'call', memberIds },
        ],
        ...extra,
      });

    const items = privateCallMenu(inCall(['a', 'st']), 'a', 'b', actions, vi.fn());
    expect(labels(items)).toEqual(['Invite to your private call']);
    items[0]!.onClick!();
    expect(actions.invite).toHaveBeenCalledWith(['b']);

    const sent = inCall(['a', 'st'], { invites: [{ id: 'i1', fromId: 'a', toId: 'b' }] });
    expect(labels(privateCallMenu(sent, 'a', 'b', actions, vi.fn()))).toEqual([
      'Cancel invitation',
    ]);

    const received = inCall(['b', 'st'], { invites: [{ id: 'i2', fromId: 'b', toId: 'a' }] });
    expect(labels(privateCallMenu(received, 'a', 'b', actions, vi.fn()))).toEqual([
      "Join Bob's private call",
      'Decline invitation',
    ]);
  });

  it('explains why a private call is not possible', () => {
    const menu = (s: RoomState) => labels(privateCallMenu(s, 'a', 'b', voice(), vi.fn()));
    expect(menu(state({}, 'night'))).toEqual(['(No private calls at night)']);
    expect(menu(state({ privateCallsAllowed: false }))).toEqual(['(Private calls are disabled)']);
    expect(
      menu(
        state({
          channels: [
            { id: 'square', kind: 'square', memberIds: ['b'] },
            { id: 'storyteller', kind: 'storyteller', memberIds: ['st', 'a'] },
          ],
        }),
      ),
    ).toEqual(['(You are with the storyteller)']);
    expect(
      menu(
        state({
          channels: [
            { id: 'square', kind: 'square', memberIds: [] },
            { id: 'call-1', kind: 'call', memberIds: ['a', 'b'] },
          ],
        }),
      ),
    ).toEqual(['(In a private call with Bob)']);
  });

  it('allows calls with the storyteller at night and when private calls are off', () => {
    const menu = (s: RoomState, self: string, other: string) =>
      labels(privateCallMenu(s, self, other, voice(), vi.fn()));
    for (const s of [state({}, 'night'), state({ privateCallsAllowed: false })]) {
      expect(menu(s, 'st', 'a')).toEqual(['Request private call']);
      expect(menu(s, 'a', 'st')).toEqual(['Request private call']);
      expect(menu(s, 'a', 'b')).not.toEqual(['Request private call']);
    }
    const talking = state({
      channels: [
        { id: 'square', kind: 'square', memberIds: ['b'] },
        { id: 'storyteller', kind: 'storyteller', memberIds: ['st', 'a'] },
      ],
    });
    expect(menu(talking, 'st', 'b')).toEqual(['(End your private talk first)']);
  });
});

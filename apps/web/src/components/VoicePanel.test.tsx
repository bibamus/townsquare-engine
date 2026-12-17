import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SQUARE_CHANNEL_ID,
  STORYTELLER_CHANNEL_ID,
  type AckResponse,
  type RoomState,
  type VoiceView,
} from '@townsquare/shared';
import type { VoiceActions } from '../lib/useRoomConnection.js';
import { gameView, voiceController as controller, voiceView } from '../test/fixtures.js';
import { VoicePanel } from './VoicePanel.js';

afterEach(cleanup);

function roomState(voice: Partial<VoiceView> = {}, phase: 'day' | 'night' = 'day'): RoomState {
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
    setup: { script: null, seats: [], tokens: [], distribution: null },
    game: gameView({ phase, dayNumber: 1, nightNumber: 1 }),
    voice: voiceView(['st', 'a', 'b', 'c'], voice),
  };
}

function actions(): VoiceActions {
  const ok = () => Promise.resolve<AckResponse>({ ok: true });
  return {
    invite: vi.fn(ok),
    respondInvite: vi.fn(ok),
    cancelInvite: vi.fn(ok),
    returnToSquare: vi.fn(ok),
    joinCall: vi.fn(ok),
    talk: vi.fn(ok),
    move: vi.fn(ok),
    setMuted: vi.fn(ok),
    muteAll: vi.fn(ok),
    returnAll: vi.fn(ok),
    setPrivateCallsAllowed: vi.fn(ok),
    setVideoAllowed: vi.fn(ok),
  };
}

const settle = () => act(() => Promise.resolve());
const channels = () => screen.getByRole('region', { name: 'Private calls' });

describe('VoicePanel', () => {
  it('connects automatically and offers the voice controls', () => {
    const connecting = controller({ status: 'connecting' });
    const { rerender } = render(
      <VoicePanel state={roomState()} selfId="a" controller={connecting} actions={actions()} />,
    );
    expect(screen.getByRole('status').textContent).toBe('Connecting to voice…');
    expect(screen.queryByRole('button', { name: /voice/i })).toBeNull();

    const connected = controller({ status: 'connected' });
    rerender(
      <VoicePanel state={roomState()} selfId="a" controller={connected} actions={actions()} />,
    );
    expect(screen.queryByText('Connecting to voice…')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mute' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Deafen' })).toBeNull();
    // Talk mode and devices live in the settings dialog.
    expect(screen.queryByLabelText('Talk mode')).toBeNull();

    const hold = screen.getByRole('button', { name: /Hold to talk/ });
    fireEvent.pointerDown(hold);
    expect(connected.setPushing).toHaveBeenLastCalledWith(true);
    fireEvent.pointerUp(hold);
    expect(connected.setPushing).toHaveBeenLastCalledWith(false);
  });

  it('explains when voice is not available', () => {
    render(
      <VoicePanel
        state={roomState({ available: false })}
        selfId="a"
        controller={controller()}
        actions={actions()}
      />,
    );
    expect(screen.getByText(/not enabled on this server/)).toBeTruthy();
    expect(screen.queryByText('Connecting to voice…')).toBeNull();
  });

  it('lists only private calls, not the town square', () => {
    const { rerender } = render(
      <VoicePanel state={roomState()} selfId="a" controller={controller()} actions={actions()} />,
    );
    expect(within(channels()).getByText('Nobody is in a private call.')).toBeTruthy();
    expect(within(channels()).queryByText(/Story/)).toBeNull();

    rerender(
      <VoicePanel
        state={roomState({
          channels: [
            { id: SQUARE_CHANNEL_ID, kind: 'square', memberIds: ['st'] },
            { id: STORYTELLER_CHANNEL_ID, kind: 'storyteller', memberIds: ['st', 'c'] },
            { id: 'call-1', kind: 'call', memberIds: ['a', 'b'] },
          ],
        })}
        selfId="a"
        controller={controller()}
        actions={actions()}
      />,
    );
    expect(within(channels()).getByRole('listitem', { name: 'With the storyteller' })).toBeTruthy();
    expect(within(channels()).getByRole('listitem', { name: 'Private call 1' })).toBeTruthy();
    expect(within(channels()).queryByRole('listitem', { name: 'Town square' })).toBeNull();
  });

  it('shows who is speaking, muted and not connected', () => {
    render(
      <VoicePanel
        state={roomState({
          channels: [
            { id: SQUARE_CHANNEL_ID, kind: 'square', memberIds: ['st'] },
            { id: 'call-1', kind: 'call', memberIds: ['a', 'b', 'c'] },
          ],
          joinedIds: ['a', 'b'],
          mutedIds: ['b'],
        })}
        selfId="a"
        controller={controller({ status: 'connected', speaking: ['b'], hearing: ['b'] })}
        actions={actions()}
      />,
    );
    const call = within(channels()).getByRole('listitem', { name: 'Private call 1' });
    expect(within(call).getByText(/Bob/).textContent).toContain('(speaking)');
    expect(within(call).getByText(/Bob/).textContent).toContain('🔇');
    expect(within(call).getByText(/Cara/).textContent).toContain('not in voice');
    expect(screen.queryByLabelText('Volume of Bob')).toBeNull();
  });

  it('lets players answer requests and return to the square', async () => {
    const acts = actions();
    const { rerender } = render(
      <VoicePanel state={roomState()} selfId="a" controller={controller()} actions={acts} />,
    );
    // Private calls are requested from the seats, not from the voice panel.
    expect(screen.queryByRole('button', { name: 'Request private call' })).toBeNull();

    rerender(
      <VoicePanel
        state={roomState({
          invites: [
            { id: 'i1', fromId: 'b', toId: 'a' },
            { id: 'i2', fromId: 'a', toId: 'c' },
          ],
        })}
        selfId="a"
        controller={controller()}
        actions={acts}
      />,
    );
    expect(screen.getByText('Bob asks for a private call.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(acts.respondInvite).toHaveBeenCalledWith('i1', true);
    await settle();
    expect(screen.getByText('Waiting for Cara…')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(acts.cancelInvite).toHaveBeenCalledWith('i2');
    await settle();

    rerender(
      <VoicePanel
        state={roomState({
          channels: [
            { id: SQUARE_CHANNEL_ID, kind: 'square', memberIds: ['st', 'c'] },
            { id: 'call-1', kind: 'call', memberIds: ['a', 'b'] },
          ],
        })}
        selfId="a"
        controller={controller()}
        actions={acts}
      />,
    );
    expect(within(channels()).getByRole('listitem', { name: 'Private call 1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Return to the square' }));
    expect(acts.returnToSquare).toHaveBeenCalled();
  });

  it('hides private call requests at night and when disabled', () => {
    const { rerender } = render(
      <VoicePanel
        state={roomState({}, 'night')}
        selfId="a"
        controller={controller({ status: 'connected' })}
        actions={actions()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Request private call' })).toBeNull();
    expect(screen.getByText('Private calls are not possible at night.')).toBeTruthy();
    expect(screen.getByTestId('voice-status').textContent).not.toContain('silent');

    rerender(
      <VoicePanel
        state={roomState({ privateCallsAllowed: false })}
        selfId="a"
        controller={controller()}
        actions={actions()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Request private call' })).toBeNull();
    expect(screen.getByText(/disabled private calls/)).toBeTruthy();
  });

  it('gives the storyteller moderation controls', async () => {
    const acts = actions();
    const { rerender } = render(
      <VoicePanel state={roomState()} selfId="st" controller={controller()} actions={acts} />,
    );
    expect(screen.queryByRole('button', { name: /Request private call/ })).toBeNull();
    // Per-player controls live in the grimoire.
    expect(screen.queryByRole('button', { name: 'Mute Bob' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Mute all' }));
    expect(acts.muteAll).toHaveBeenCalledWith(true);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Everyone to the square' }));
    expect(acts.returnAll).toHaveBeenCalled();
    await settle();
    fireEvent.click(screen.getByLabelText('Allow private calls'));
    expect(acts.setPrivateCallsAllowed).toHaveBeenCalledWith(false);
    await settle();

    rerender(
      <VoicePanel
        state={roomState({
          channels: [
            { id: SQUARE_CHANNEL_ID, kind: 'square', memberIds: ['st', 'c'] },
            { id: STORYTELLER_CHANNEL_ID, kind: 'storyteller', memberIds: ['a', 'b'] },
          ],
          invites: [{ id: 'i1', fromId: 'b', toId: 'c' }],
        })}
        selfId="st"
        controller={controller()}
        actions={acts}
      />,
    );
    expect(screen.getByText('Bob asked Cara')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'End private talk' }));
    expect(acts.talk).toHaveBeenLastCalledWith([]);
  });

  it('lets the storyteller join and leave private calls', async () => {
    const acts = actions();
    const calls = (st: 'square' | 'call') => [
      { id: SQUARE_CHANNEL_ID, kind: 'square' as const, memberIds: st === 'square' ? ['st'] : [] },
      {
        id: 'call-1',
        kind: 'call' as const,
        memberIds: st === 'call' ? ['a', 'b', 'st'] : ['a', 'b'],
      },
    ];
    const { rerender } = render(
      <VoicePanel
        state={roomState({ channels: calls('square') })}
        selfId="st"
        controller={controller()}
        actions={acts}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Return to the square' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Join Private call 1' }));
    expect(acts.joinCall).toHaveBeenCalledWith('call-1');
    await settle();

    rerender(
      <VoicePanel
        state={roomState({ channels: calls('call') })}
        selfId="st"
        controller={controller()}
        actions={acts}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Join Private call 1' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Return to the square' }));
    expect(acts.returnToSquare).toHaveBeenCalled();
  });

  it('offers the camera when video is available', () => {
    const live = { status: 'connected', videoSupported: true } as const;
    const { rerender } = render(
      <VoicePanel
        state={roomState()}
        selfId="a"
        controller={controller(live)}
        actions={actions()}
      />,
    );
    expect(screen.queryByRole('group', { name: 'Camera' })).toBeNull();

    const off = controller(live);
    rerender(
      <VoicePanel
        state={roomState({
          videoAvailable: true,
          cameraIds: ['b'],
          channels: [
            { id: SQUARE_CHANNEL_ID, kind: 'square', memberIds: ['st', 'c'] },
            { id: 'call-1', kind: 'call', memberIds: ['a', 'b'] },
          ],
        })}
        selfId="a"
        controller={off}
        actions={actions()}
      />,
    );
    // The camera is toggled from the room toolbar, the panel only picks the device.
    expect(screen.queryByRole('button', { name: /camera/ })).toBeNull();
    expect(screen.getByText('· camera', { exact: false })).toBeTruthy();

    const on = controller({ ...live, cameraOn: true });
    rerender(
      <VoicePanel
        state={roomState({ videoAvailable: true })}
        selfId="a"
        controller={on}
        actions={actions()}
      />,
    );
    expect(screen.queryByRole('button', { name: /camera/ })).toBeNull();

    rerender(
      <VoicePanel
        state={roomState({ videoAvailable: true, videoAllowed: false })}
        selfId="a"
        controller={on}
        actions={actions()}
      />,
    );
    expect(screen.getByText('The storyteller has turned off video.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /camera/ })).toBeNull();
  });

  it('lets the storyteller turn video off', async () => {
    const acts = actions();
    render(
      <VoicePanel
        state={roomState({ videoAvailable: true })}
        selfId="st"
        controller={controller()}
        actions={acts}
      />,
    );
    fireEvent.click(screen.getByLabelText('Allow video'));
    expect(acts.setVideoAllowed).toHaveBeenCalledWith(false);
    await settle();
  });

  it('reports failed actions', async () => {
    const acts = actions();
    acts.returnAll = vi.fn(() =>
      Promise.resolve<AckResponse>({
        ok: false,
        error: { code: 'FORBIDDEN', message: 'Nope' },
      }),
    );
    render(<VoicePanel state={roomState()} selfId="st" controller={controller()} actions={acts} />);
    fireEvent.click(screen.getByRole('button', { name: 'Everyone to the square' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Nope');
  });
});

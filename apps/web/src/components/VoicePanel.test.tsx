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
import type { VoiceController } from '../lib/voice/useVoice.js';
import type { VoiceClientState } from '../lib/voice/voice-client.js';
import { gameView, voiceView } from '../test/fixtures.js';
import { VoicePanel } from './VoicePanel.js';

afterEach(cleanup);

function roomState(voice: Partial<VoiceView> = {}): RoomState {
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
    game: gameView({ phase: 'day', dayNumber: 1, nightNumber: 1 }),
    voice: voiceView(['st', 'a', 'b', 'c'], voice),
  };
}

function controller(state: Partial<VoiceClientState> = {}): VoiceController {
  return {
    state: {
      status: 'idle',
      error: undefined,
      micAvailable: true,
      selfMuted: false,
      deafened: false,
      mode: 'push',
      pushing: false,
      transmitting: false,
      speaking: [],
      hearing: [],
      inputDeviceId: undefined,
      outputDeviceId: undefined,
      volumes: {},
      videoSupported: false,
      cameraStarting: false,
      cameraOn: false,
      cameraDeviceId: undefined,
      localVideo: undefined,
      videos: [],
      ...state,
    },
    join: vi.fn(),
    leave: vi.fn(),
    setSelfMuted: vi.fn(),
    setDeafened: vi.fn(),
    setMode: vi.fn(),
    setPushing: vi.fn(),
    setVolume: vi.fn(),
    setInputDevice: vi.fn(),
    setOutputDevice: vi.fn(),
    startCamera: vi.fn(),
    stopCamera: vi.fn(),
    setCameraDevice: vi.fn(),
    reportTile: vi.fn(),
  };
}

function actions(): VoiceActions {
  const ok = () => Promise.resolve<AckResponse>({ ok: true });
  return {
    invite: vi.fn(ok),
    respondInvite: vi.fn(ok),
    cancelInvite: vi.fn(ok),
    returnToSquare: vi.fn(ok),
    talk: vi.fn(ok),
    move: vi.fn(ok),
    setMuted: vi.fn(ok),
    muteAll: vi.fn(ok),
    returnAll: vi.fn(ok),
    setWhispersAllowed: vi.fn(ok),
    setVideoAllowed: vi.fn(ok),
  };
}

const settle = () => act(() => Promise.resolve());
const channels = () => screen.getByRole('list', { name: 'Voice channels' });

describe('VoicePanel', () => {
  it('joins and leaves voice', () => {
    const idle = controller();
    const { rerender } = render(
      <VoicePanel state={roomState()} selfId="a" controller={idle} actions={actions()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Join voice' }));
    expect(idle.join).toHaveBeenCalled();

    const connected = controller({ status: 'connected' });
    rerender(
      <VoicePanel state={roomState()} selfId="a" controller={connected} actions={actions()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
    expect(connected.setSelfMuted).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Deafen' }));
    expect(connected.setDeafened).toHaveBeenCalledWith(true);
    fireEvent.change(screen.getByLabelText('Talk mode'), { target: { value: 'open' } });
    expect(connected.setMode).toHaveBeenCalledWith('open');

    const hold = screen.getByRole('button', { name: /Hold to talk/ });
    fireEvent.pointerDown(hold);
    expect(connected.setPushing).toHaveBeenLastCalledWith(true);
    fireEvent.pointerUp(hold);
    expect(connected.setPushing).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByRole('button', { name: 'Leave voice' }));
    expect(connected.leave).toHaveBeenCalled();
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
    expect(screen.queryByRole('button', { name: 'Join voice' })).toBeNull();
  });

  it('shows who is speaking, muted and not connected', () => {
    render(
      <VoicePanel
        state={roomState({ joinedIds: ['a', 'b'], mutedIds: ['b'] })}
        selfId="a"
        controller={controller({ status: 'connected', speaking: ['b'], hearing: ['b'] })}
        actions={actions()}
      />,
    );
    const square = within(channels()).getByRole('listitem', { name: 'Town square' });
    expect(within(square).getByText(/Bob/).textContent).toContain('(speaking)');
    expect(within(square).getByText(/Bob/).textContent).toContain('🔇');
    expect(within(square).getByText(/Cara/).textContent).toContain('not in voice');
    expect(screen.getByLabelText('Volume of Bob')).toBeTruthy();
    expect(screen.queryByLabelText('Volume of Cara')).toBeNull();
  });

  it('lets players invite, answer invites and return to the square', async () => {
    const acts = actions();
    const { rerender } = render(
      <VoicePanel state={roomState()} selfId="a" controller={controller()} actions={acts} />,
    );
    fireEvent.click(screen.getByLabelText('Bob'));
    fireEvent.click(screen.getByLabelText('Cara'));
    fireEvent.click(screen.getByRole('button', { name: 'Invite to whisper' }));
    expect(acts.invite).toHaveBeenCalledWith(['b', 'c']);
    await settle();
    // The storyteller can't be invited.
    expect(screen.queryByLabelText('Story')).toBeNull();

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
            { id: 'w-1', kind: 'whisper', memberIds: ['a', 'b'] },
          ],
        })}
        selfId="a"
        controller={controller()}
        actions={acts}
      />,
    );
    expect(within(channels()).getByRole('listitem', { name: 'Whisper 1' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Return to the square' }));
    expect(acts.returnToSquare).toHaveBeenCalled();
  });

  it('hides whisper invites at night and when disabled', () => {
    const { rerender } = render(
      <VoicePanel
        state={roomState({ squareMuted: true })}
        selfId="a"
        controller={controller({ status: 'connected' })}
        actions={actions()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Invite to whisper' })).toBeNull();
    expect(screen.getByTestId('voice-status').textContent).toContain('the square is silent');

    rerender(
      <VoicePanel
        state={roomState({ whispersAllowed: false })}
        selfId="a"
        controller={controller()}
        actions={actions()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Invite to whisper' })).toBeNull();
    expect(screen.getByText(/disabled whispers/)).toBeTruthy();
  });

  it('gives the storyteller moderation controls', async () => {
    const acts = actions();
    const { rerender } = render(
      <VoicePanel state={roomState()} selfId="st" controller={controller()} actions={acts} />,
    );
    expect(screen.queryByRole('button', { name: 'Invite to whisper' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Talk privately with Alice' }));
    expect(acts.talk).toHaveBeenCalledWith(['a']);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Mute Bob' }));
    expect(acts.setMuted).toHaveBeenCalledWith('b', true);
    await settle();
    fireEvent.change(screen.getByLabelText('Move Cara'), {
      target: { value: STORYTELLER_CHANNEL_ID },
    });
    expect(acts.move).toHaveBeenCalledWith('c', STORYTELLER_CHANNEL_ID);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Mute all' }));
    expect(acts.muteAll).toHaveBeenCalledWith(true);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Everyone to the square' }));
    expect(acts.returnAll).toHaveBeenCalled();
    await settle();
    fireEvent.click(screen.getByLabelText('Allow whispers'));
    expect(acts.setWhispersAllowed).toHaveBeenCalledWith(false);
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
    expect(screen.getByText('Bob invited Cara')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop talking privately with Alice' }));
    expect(acts.talk).toHaveBeenLastCalledWith(['b']);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'End private talk' }));
    expect(acts.talk).toHaveBeenLastCalledWith([]);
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
        state={roomState({ videoAvailable: true, cameraIds: ['b'] })}
        selfId="a"
        controller={off}
        actions={actions()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Turn camera on' }));
    expect(off.startCamera).toHaveBeenCalled();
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
    fireEvent.click(screen.getByRole('button', { name: 'Turn camera off' }));
    expect(on.stopCamera).toHaveBeenCalled();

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

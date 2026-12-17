import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SQUARE_CHANNEL_ID,
  STORYTELLER_CHANNEL_ID,
  type AckResponse,
  type RoomState,
  type VoiceView,
} from '@townsquare/shared';
import type { VoiceActions } from '../lib/useRoomConnection.js';
import { gameView, voiceView } from '../test/fixtures.js';
import { SeatVoiceControls } from './SeatVoiceControls.js';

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
    ],
    setup: { script: null, seats: [], tokens: [], distribution: null },
    game: gameView({ phase: 'night', dayNumber: 1, nightNumber: 1 }),
    voice: voiceView(['st', 'a', 'b'], voice),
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

describe('SeatVoiceControls', () => {
  it('lets the storyteller talk to, mute, move and call a player', async () => {
    const acts = actions();
    render(<SeatVoiceControls state={roomState()} selfId="st" playerId="a" actions={acts} />);
    expect(screen.getByText('Town square', { exact: false })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Talk privately with Alice' }));
    expect(acts.talk).toHaveBeenCalledWith(['a']);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Mute Alice' }));
    expect(acts.setMuted).toHaveBeenCalledWith('a', true);
    await settle();
    fireEvent.change(screen.getByLabelText('Move Alice'), {
      target: { value: STORYTELLER_CHANNEL_ID },
    });
    expect(acts.move).toHaveBeenCalledWith('a', STORYTELLER_CHANNEL_ID);
    await settle();
    // Possible at night: the storyteller is exempt.
    fireEvent.click(screen.getByRole('button', { name: 'Request private call' }));
    expect(acts.invite).toHaveBeenCalledWith(['a']);
  });

  it('releases a player from a private talk and answers their request', async () => {
    const acts = actions();
    render(
      <SeatVoiceControls
        state={roomState({
          channels: [
            { id: SQUARE_CHANNEL_ID, kind: 'square', memberIds: [] },
            { id: STORYTELLER_CHANNEL_ID, kind: 'storyteller', memberIds: ['st', 'a', 'b'] },
          ],
          invites: [{ id: 'i1', fromId: 'b', toId: 'st' }],
        })}
        selfId="st"
        playerId="b"
        actions={acts}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Stop talking privately with Bob' }));
    expect(acts.talk).toHaveBeenCalledWith(['a']);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Accept private call' }));
    expect(acts.respondInvite).toHaveBeenCalledWith('i1', true);
    await settle();
  });
});

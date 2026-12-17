import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomState } from '@townsquare/shared';
import { gameView, voiceView } from '../test/fixtures.js';
import { LobbyView, type LobbyViewProps } from './LobbyView.js';

const state: RoomState = {
  code: 'ABC234',
  storytellerId: 'st',
  maxPlayers: 20,
  participants: [
    { id: 'st', name: 'Story', role: 'storyteller', connected: true },
    { id: 'a', name: 'Alice', role: 'player', connected: true },
    { id: 'b', name: 'Bob', role: 'player', connected: false },
  ],
  setup: { script: null, seats: [], tokens: [], distribution: null },
  game: gameView(),
  voice: voiceView(),
};

const renderLobby = (props: Partial<LobbyViewProps> = {}) => {
  const onKick = vi.fn();
  const onLeave = vi.fn();
  render(
    <LobbyView
      state={state}
      selfId="st"
      shareUrl="http://host/room/ABC234"
      onKick={onKick}
      onLeave={onLeave}
      {...props}
    />,
  );
  return { onKick, onLeave };
};

afterEach(cleanup);

describe('LobbyView', () => {
  it('lists participants with presence and roles', () => {
    renderLobby({ selfId: 'a' });
    expect(screen.getByTestId('room-code').textContent).toBe('ABC234');
    expect(screen.getByText('2 / 20')).toBeTruthy();
    const items = within(screen.getByRole('list', { name: 'Participants' })).getAllByRole(
      'listitem',
    );
    expect(items.map((li) => li.textContent)).toEqual(['StoryStoryteller', 'Alice(you)', 'Bob']);
    expect(within(items[2]!).getByLabelText('Offline')).toBeTruthy();
  });

  it('lets the storyteller remove players and close the room', () => {
    const { onKick, onLeave } = renderLobby();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Bob' }));
    expect(onKick).toHaveBeenCalledWith('b');
    fireEvent.click(screen.getByRole('button', { name: 'Close room' }));
    expect(onLeave).toHaveBeenCalled();
  });

  it('hides storyteller controls from players', () => {
    renderLobby({ selfId: 'a' });
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Leave room' })).toBeTruthy();
  });

  it('shows volume sliders for other participants when given', () => {
    const onVolume = vi.fn();
    renderLobby({ selfId: 'a', volumes: { b: 0.4 }, onVolume });
    expect(screen.queryByLabelText('Volume of Alice')).toBeNull();
    expect((screen.getByLabelText('Volume of Bob') as HTMLInputElement).value).toBe('0.4');
    fireEvent.change(screen.getByLabelText('Volume of Story'), { target: { value: '0.5' } });
    expect(onVolume).toHaveBeenCalledWith('st', 0.5);
  });

  it('hides volume sliders without voice', () => {
    renderLobby({ selfId: 'a' });
    expect(screen.queryByLabelText(/Volume of/)).toBeNull();
  });
});

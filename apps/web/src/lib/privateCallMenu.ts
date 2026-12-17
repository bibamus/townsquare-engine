import { STORYTELLER_CHANNEL_ID, type AckResponse, type RoomState } from '@townsquare/shared';
import type { SeatMenuItem } from '../components/TownSquare.js';
import type { VoiceActions } from './useRoomConnection.js';

/** Seat menu for players: request, answer or cancel a private call, or invite into yours. */
export function privateCallMenu(
  state: RoomState,
  selfId: string,
  playerId: string,
  voice: Pick<VoiceActions, 'invite' | 'respondInvite' | 'cancelInvite'>,
  onResult: (res: AckResponse) => void,
): SeatMenuItem[] {
  if (selfId === state.storytellerId || playerId === selfId) return [];
  if (!state.voice.available) return [{ label: 'Voice is not available', disabled: true }];
  const { invites, channels } = state.voice;
  const name = state.participants.find((p) => p.id === playerId)?.name ?? 'Unknown';

  const own = channels.find((c) => c.memberIds.includes(selfId));
  const theirs = channels.find((c) => c.memberIds.includes(playerId));
  const ownCall = own?.kind === 'call' ? own : undefined;

  const incoming = invites.find((i) => i.fromId === playerId && i.toId === selfId);
  if (incoming) {
    const join = theirs?.kind === 'call';
    return [
      {
        label: join ? `Join ${name}'s private call` : 'Accept private call',
        onClick: () => void voice.respondInvite(incoming.id, true).then(onResult),
      },
      {
        label: join ? 'Decline invitation' : 'Decline private call',
        onClick: () => void voice.respondInvite(incoming.id, false).then(onResult),
      },
    ];
  }
  const outgoing = invites.find((i) => i.fromId === selfId && i.toId === playerId);
  if (outgoing) {
    return [
      {
        label: ownCall ? 'Cancel invitation' : 'Cancel private call request',
        onClick: () => void voice.cancelInvite(outgoing.id).then(onResult),
      },
    ];
  }

  if (ownCall?.memberIds.includes(playerId)) {
    return [{ label: `In a private call with ${name}`, disabled: true }];
  }
  const reason =
    state.game.phase === 'night'
      ? 'No private calls at night'
      : !state.voice.privateCallsAllowed
        ? 'Private calls are disabled'
        : own?.id === STORYTELLER_CHANNEL_ID
          ? 'You are with the storyteller'
          : undefined;
  if (reason) return [{ label: reason, disabled: true }];
  return [
    {
      label: ownCall ? 'Invite to your private call' : 'Request private call',
      onClick: () => void voice.invite([playerId]).then(onResult),
    },
  ];
}

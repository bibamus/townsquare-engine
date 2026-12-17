import { useState } from 'react';
import {
  SQUARE_CHANNEL_ID,
  STORYTELLER_CHANNEL_ID,
  type AckResponse,
  type RoomState,
} from '@townsquare/shared';
import { privateCallMenu } from '../lib/privateCallMenu.js';
import { inputClass, panelClass, useAction } from '../lib/useAction.js';
import type { VoiceActions } from '../lib/useRoomConnection.js';
import { Button, ErrorMessage } from './ui.js';
import { channelLabel } from './VoicePanel.js';

export interface SeatVoiceControlsProps {
  state: RoomState;
  selfId: string;
  playerId: string;
  actions: VoiceActions;
}

const smallButton = 'px-2 py-1 text-xs';

/** Storyteller voice controls for one player in the grimoire: talk, mute, move, private calls. */
export function SeatVoiceControls({ state, selfId, playerId, actions }: SeatVoiceControlsProps) {
  const { voice } = state;
  const [error, setError] = useState<string>();
  const onResult = (res: AckResponse) => setError(res.ok ? undefined : res.error.message);
  const { busy, run } = useAction(onResult);

  const name = state.participants.find((p) => p.id === playerId)?.name ?? 'Unknown';
  const calls = voice.channels.filter((c) => c.kind === 'call');
  const channel = voice.channels.find((c) => c.memberIds.includes(playerId));
  const privateIds = voice.channels.find((c) => c.id === STORYTELLER_CHANNEL_ID)?.memberIds ?? [];
  const isPrivate = privateIds.includes(playerId);
  const muted = voice.mutedIds.includes(playerId);
  const menu = privateCallMenu(state, selfId, playerId, actions, onResult);

  return (
    <section className={panelClass} aria-label={`Voice: ${name}`} aria-busy={busy}>
      <h3 className="text-sm uppercase tracking-widest text-slate-400">Voice</h3>
      <p className="text-xs text-slate-400">
        {channel ? channelLabel(channel, calls.indexOf(channel) + 1) : 'Not in a channel'}
        {!voice.joinedIds.includes(playerId) && ' · not in voice'}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className={smallButton}
          variant="secondary"
          disabled={busy}
          aria-label={
            isPrivate ? `Stop talking privately with ${name}` : `Talk privately with ${name}`
          }
          onClick={() =>
            void run(() =>
              actions.talk(
                isPrivate
                  ? privateIds.filter((id) => id !== playerId && id !== selfId)
                  : [...privateIds.filter((id) => id !== selfId), playerId],
              ),
            )
          }
        >
          {isPrivate ? 'Release' : 'Talk privately'}
        </Button>
        <Button
          className={smallButton}
          variant={muted ? 'danger' : 'secondary'}
          disabled={busy}
          aria-label={muted ? `Unmute ${name}` : `Mute ${name}`}
          onClick={() => void run(() => actions.setMuted(playerId, !muted))}
        >
          {muted ? 'Unmute' : 'Mute'}
        </Button>
        <select
          className={`${inputClass} px-1 py-0.5 text-xs`}
          aria-label={`Move ${name}`}
          value={channel?.id ?? SQUARE_CHANNEL_ID}
          disabled={busy}
          onChange={(e) => void run(() => actions.move(playerId, e.target.value))}
        >
          <option value={SQUARE_CHANNEL_ID}>Square</option>
          <option value={STORYTELLER_CHANNEL_ID}>Storyteller</option>
          {calls.map((c, i) => (
            <option key={c.id} value={c.id}>
              Private call {i + 1}
            </option>
          ))}
        </select>
      </div>
      {menu.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {menu.map((item) =>
            item.disabled ? (
              <span key={item.label} className="text-xs text-slate-500">
                {item.label}
              </span>
            ) : (
              <Button
                key={item.label}
                className={smallButton}
                variant="secondary"
                disabled={busy}
                onClick={item.onClick}
              >
                {item.label}
              </Button>
            ),
          )}
        </div>
      )}
      <ErrorMessage>{error}</ErrorMessage>
    </section>
  );
}

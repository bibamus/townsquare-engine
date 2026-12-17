import { useState } from 'react';
import {
  SQUARE_CHANNEL_ID,
  STORYTELLER_CHANNEL_ID,
  type AckResponse,
  type RoomState,
  type VoiceChannelView,
} from '@townsquare/shared';
import { panelClass, useAction } from '../lib/useAction.js';
import type { VoiceActions } from '../lib/useRoomConnection.js';
import { PUSH_TO_TALK_CODE, type VoiceController } from '../lib/voice/useVoice.js';
import { Button, ErrorMessage } from './ui.js';

export interface VoicePanelProps {
  state: RoomState;
  selfId: string;
  controller: VoiceController;
  actions: VoiceActions;
}

const smallButton = 'px-2 py-1 text-xs';

export function channelLabel(channel: VoiceChannelView, index: number): string {
  if (channel.id === SQUARE_CHANNEL_ID) return 'Town square';
  if (channel.id === STORYTELLER_CHANNEL_ID) return 'With the storyteller';
  return `Private call ${index}`;
}

/** Voice chat: connection, own controls, channels, private calls and storyteller moderation. */
export function VoicePanel({ state, selfId, controller, actions }: VoicePanelProps) {
  const { voice } = state;
  const isStoryteller = state.storytellerId === selfId;
  const client = controller.state;
  const connected = client.status === 'connected';
  const [error, setError] = useState<string>();
  const onResult = (res: AckResponse) => setError(res.ok ? undefined : res.error.message);
  const { busy, run } = useAction(onResult);
  const videoOffered = connected && client.videoSupported && voice.videoAvailable;
  const cameraIds = new Set(voice.cameraIds);

  const names = new Map(state.participants.map((p) => [p.id, p.name]));
  const nameOf = (id: string) => (id === selfId ? 'You' : (names.get(id) ?? 'Unknown'));
  const joined = new Set(voice.joinedIds);
  const muted = new Set(voice.mutedIds);
  const speaking = new Set(client.speaking);
  const own = voice.channels.find((c) => c.memberIds.includes(selfId));
  const calls = voice.channels.filter((c) => c.kind === 'call');
  const storytellerChannel = voice.channels.find((c) => c.id === STORYTELLER_CHANNEL_ID);
  const privateChannels = voice.channels.filter((c) => c.id !== SQUARE_CHANNEL_ID);

  const incoming = voice.invites.filter((i) => i.toId === selfId);
  const outgoing = voice.invites.filter((i) => i.fromId === selfId);
  const otherInvites = isStoryteller
    ? voice.invites.filter((i) => i.toId !== selfId && i.fromId !== selfId)
    : [];

  const isNight = state.game.phase === 'night';

  const channelIndex = (channel: VoiceChannelView) => calls.indexOf(channel) + 1;

  return (
    <section className={panelClass} aria-label="Voice">
      <h2 className="text-sm uppercase tracking-widest text-slate-400">Voice</h2>

      {!voice.available && (
        <p className="text-sm text-slate-400">Voice chat is not enabled on this server.</p>
      )}
      {voice.available && !connected && (
        <p role="status" className="text-sm text-slate-400">
          Connecting to voice…
        </p>
      )}

      {connected && (
        <div className="flex flex-col gap-2">
          {client.micAvailable &&
            client.mode === 'push' &&
            !client.selfMuted &&
            !client.deafened && (
              <button
                type="button"
                className={`select-none rounded-md px-3 py-2 text-sm font-medium ${
                  client.pushing ? 'bg-emerald-500 text-white' : 'bg-slate-800 text-slate-100'
                }`}
                onPointerDown={() => controller.setPushing(true)}
                onPointerUp={() => controller.setPushing(false)}
                onPointerLeave={() => controller.setPushing(false)}
                onPointerCancel={() => controller.setPushing(false)}
              >
                {client.pushing
                  ? 'Talking…'
                  : `Hold to talk (or hold ${PUSH_TO_TALK_CODE.replace('Key', '')})`}
              </button>
            )}
          <p className="text-xs text-slate-500" data-testid="voice-status">
            {!client.micAvailable
              ? 'Listening only.'
              : client.transmitting
                ? 'Your microphone is on.'
                : 'Your microphone is off.'}
            {muted.has(selfId) && ' The storyteller muted you.'}
          </p>
        </div>
      )}
      {videoOffered && !voice.videoAllowed && (
        <p className="text-xs text-slate-500">The storyteller has turned off video.</p>
      )}
      <ErrorMessage>{client.error}</ErrorMessage>

      {own &&
        own.id !== SQUARE_CHANNEL_ID &&
        !(isStoryteller && own.id === STORYTELLER_CHANNEL_ID) && (
          <Button
            className={smallButton}
            variant="secondary"
            disabled={busy}
            onClick={() => void run(actions.returnToSquare)}
          >
            Return to the square
          </Button>
        )}

      {incoming.length > 0 && (
        <ul aria-label="Private call requests" className="flex flex-col gap-1 text-sm">
          {incoming.map((invite) => (
            <li key={invite.id} className="flex flex-wrap items-center gap-2">
              <span className="flex-1 text-slate-200">
                {nameOf(invite.fromId)} asks for a private call.
              </span>
              <Button
                className={smallButton}
                disabled={busy}
                onClick={() => void run(() => actions.respondInvite(invite.id, true))}
              >
                Accept
              </Button>
              <Button
                className={smallButton}
                variant="secondary"
                disabled={busy}
                onClick={() => void run(() => actions.respondInvite(invite.id, false))}
              >
                Decline
              </Button>
            </li>
          ))}
        </ul>
      )}
      {(outgoing.length > 0 || otherInvites.length > 0) && (
        <ul aria-label="Pending requests" className="flex flex-col gap-1 text-xs text-slate-400">
          {[...outgoing, ...otherInvites].map((invite) => (
            <li key={invite.id} className="flex items-center gap-2">
              <span className="flex-1">
                {invite.fromId === selfId
                  ? `Waiting for ${nameOf(invite.toId)}…`
                  : `${nameOf(invite.fromId)} asked ${nameOf(invite.toId)}`}
              </span>
              {invite.fromId === selfId && (
                <Button
                  className={smallButton}
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void run(() => actions.cancelInvite(invite.id))}
                >
                  Cancel
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <section aria-label="Private calls" className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold text-slate-300">Private calls</h3>
        {privateChannels.length === 0 && (
          <p className="text-xs text-slate-500">Nobody is in a private call.</p>
        )}
        <ol className="flex flex-col gap-2">
          {privateChannels.map((channel) => {
            const label = channelLabel(channel, channelIndex(channel));
            return (
              <li key={channel.id} aria-label={label}>
                <div className="flex items-center gap-2">
                  <h4 className="flex-1 text-xs font-semibold text-slate-300">
                    {label}
                    {own?.id === channel.id && (
                      <span className="ml-1 font-normal text-indigo-300">· you are here</span>
                    )}
                  </h4>
                  {isStoryteller && channel.kind === 'call' && own?.id !== channel.id && (
                    <Button
                      className="px-2 py-0.5 text-xs"
                      variant="secondary"
                      disabled={busy}
                      aria-label={`Join ${label}`}
                      onClick={() => void run(() => actions.joinCall(channel.id))}
                    >
                      Join
                    </Button>
                  )}
                </div>
                <ul className="mt-1 flex flex-col gap-1">
                  {channel.memberIds.map((id) => (
                    <li key={id} className="flex items-center gap-2 text-sm">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          speaking.has(id)
                            ? 'bg-emerald-400'
                            : joined.has(id)
                              ? 'bg-slate-500'
                              : 'border border-slate-600'
                        }`}
                        aria-hidden
                      />
                      <span
                        className={`min-w-0 flex-1 truncate ${joined.has(id) ? 'text-slate-100' : 'text-slate-500'}`}
                      >
                        {nameOf(id)}
                        {id === state.storytellerId && ' (storyteller)'}
                        {speaking.has(id) && <span className="sr-only"> (speaking)</span>}
                        {muted.has(id) && ' 🔇'}
                        {cameraIds.has(id) && (
                          <span className="text-xs text-slate-400"> · camera</span>
                        )}
                        {!joined.has(id) && <span className="text-xs"> · not in voice</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
      </section>

      {!isStoryteller && !voice.privateCallsAllowed && (
        <p className="text-xs text-slate-500">The storyteller has disabled private calls.</p>
      )}
      {!isStoryteller && voice.privateCallsAllowed && isNight && (
        <p className="text-xs text-slate-500">Private calls are not possible at night.</p>
      )}
      {!isStoryteller && voice.privateCallsAllowed && !isNight && (
        <p className="text-xs text-slate-500">
          Click a player's seat on the town square to request a private call.
        </p>
      )}

      {isStoryteller && (
        <div className="flex flex-wrap gap-2 border-t border-slate-800 pt-2">
          <Button
            className={smallButton}
            variant="secondary"
            disabled={busy}
            onClick={() => void run(() => actions.muteAll(true))}
          >
            Mute all
          </Button>
          <Button
            className={smallButton}
            variant="secondary"
            disabled={busy || voice.mutedIds.length === 0}
            onClick={() => void run(() => actions.muteAll(false))}
          >
            Unmute all
          </Button>
          <Button
            className={smallButton}
            variant="secondary"
            disabled={busy}
            onClick={() => void run(actions.returnAll)}
          >
            Everyone to the square
          </Button>
          {storytellerChannel && (
            <Button
              className={smallButton}
              variant="secondary"
              disabled={busy}
              onClick={() => void run(() => actions.talk([]))}
            >
              End private talk
            </Button>
          )}
          <label className="flex items-center gap-1 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={voice.privateCallsAllowed}
              disabled={busy}
              onChange={(e) => void run(() => actions.setPrivateCallsAllowed(e.target.checked))}
            />
            Allow private calls
          </label>
          {voice.videoAvailable && (
            <label className="flex items-center gap-1 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={voice.videoAllowed}
                disabled={busy}
                onChange={(e) => void run(() => actions.setVideoAllowed(e.target.checked))}
              />
              Allow video
            </label>
          )}
        </div>
      )}
      <ErrorMessage>{error}</ErrorMessage>
    </section>
  );
}

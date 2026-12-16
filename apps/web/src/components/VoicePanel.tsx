import { useEffect, useState } from 'react';
import {
  SQUARE_CHANNEL_ID,
  STORYTELLER_CHANNEL_ID,
  type AckResponse,
  type RoomState,
  type VoiceChannelView,
} from '@townsquare/shared';
import { inputClass, panelClass, useAction } from '../lib/useAction.js';
import type { VoiceActions } from '../lib/useRoomConnection.js';
import { PUSH_TO_TALK_CODE, type VoiceController } from '../lib/voice/useVoice.js';
import { Button, ErrorMessage } from './ui.js';
import { VideoTile } from './VideoTile.js';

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
  return `Whisper ${index}`;
}

function useAudioDevices(enabled: boolean) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
    if (!enabled || !media?.enumerateDevices) return;
    let cancelled = false;
    const refresh = () =>
      void media.enumerateDevices().then(
        (list) => !cancelled && setDevices(list.filter((d) => d.deviceId !== '')),
        () => undefined,
      );
    refresh();
    media.addEventListener?.('devicechange', refresh);
    return () => {
      cancelled = true;
      media.removeEventListener?.('devicechange', refresh);
    };
  }, [enabled]);
  return {
    inputs: devices.filter((d) => d.kind === 'audioinput'),
    outputs: devices.filter((d) => d.kind === 'audiooutput'),
    cameras: devices.filter((d) => d.kind === 'videoinput'),
  };
}

/** Voice chat: connection, own controls, channels, whispers and storyteller moderation. */
export function VoicePanel({ state, selfId, controller, actions }: VoicePanelProps) {
  const { voice } = state;
  const isStoryteller = state.storytellerId === selfId;
  const client = controller.state;
  const connected = client.status === 'connected';
  const [error, setError] = useState<string>();
  const onResult = (res: AckResponse) => setError(res.ok ? undefined : res.error.message);
  const { busy, run } = useAction(onResult);
  const [picked, setPicked] = useState<string[]>([]);
  const { inputs, outputs, cameras } = useAudioDevices(connected);
  const videoOffered = connected && client.videoSupported && voice.videoAvailable;
  const cameraIds = new Set(voice.cameraIds);

  const names = new Map(state.participants.map((p) => [p.id, p.name]));
  const nameOf = (id: string) => (id === selfId ? 'You' : (names.get(id) ?? 'Unknown'));
  const joined = new Set(voice.joinedIds);
  const muted = new Set(voice.mutedIds);
  const speaking = new Set(client.speaking);
  const own = voice.channels.find((c) => c.memberIds.includes(selfId));
  const whispers = voice.channels.filter((c) => c.kind === 'whisper');
  const storytellerChannel = voice.channels.find((c) => c.id === STORYTELLER_CHANNEL_ID);
  const privateIds = new Set(storytellerChannel?.memberIds ?? []);

  const incoming = voice.invites.filter((i) => i.toId === selfId);
  const outgoing = voice.invites.filter((i) => i.fromId === selfId);
  const otherInvites = isStoryteller
    ? voice.invites.filter((i) => i.toId !== selfId && i.fromId !== selfId)
    : [];

  const invitable = state.participants.filter(
    (p) => p.id !== selfId && p.id !== state.storytellerId,
  );
  const pickedValid = picked.filter((id) => invitable.some((p) => p.id === id));
  const canWhisper = !isStoryteller && voice.whispersAllowed && !voice.squareMuted;

  const channelIndex = (channel: VoiceChannelView) => whispers.indexOf(channel) + 1;

  return (
    <section className={panelClass} aria-label="Voice">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm uppercase tracking-widest text-slate-400">Voice</h2>
        {voice.available &&
          (client.status === 'idle' ? (
            <Button className={smallButton} onClick={controller.join}>
              Join voice
            </Button>
          ) : (
            <Button className={smallButton} variant="secondary" onClick={controller.leave}>
              {client.status === 'connecting' ? 'Cancel' : 'Leave voice'}
            </Button>
          ))}
      </div>

      {!voice.available && (
        <p className="text-sm text-slate-400">Voice chat is not enabled on this server.</p>
      )}
      {client.status === 'connecting' && (
        <p role="status" className="text-sm text-slate-400">
          Connecting to voice…
        </p>
      )}

      {connected && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              className={smallButton}
              variant={client.selfMuted ? 'danger' : 'secondary'}
              aria-pressed={client.selfMuted}
              disabled={!client.micAvailable}
              onClick={() => controller.setSelfMuted(!client.selfMuted)}
            >
              {client.selfMuted ? 'Unmute' : 'Mute'}
            </Button>
            <Button
              className={smallButton}
              variant={client.deafened ? 'danger' : 'secondary'}
              aria-pressed={client.deafened}
              onClick={() => controller.setDeafened(!client.deafened)}
            >
              {client.deafened ? 'Undeafen' : 'Deafen'}
            </Button>
            <select
              className={`${inputClass} py-1 text-xs`}
              aria-label="Talk mode"
              value={client.mode}
              onChange={(e) => controller.setMode(e.target.value === 'open' ? 'open' : 'push')}
            >
              <option value="push">Push to talk</option>
              <option value="open">Open mic</option>
            </select>
          </div>
          {client.micAvailable && client.mode === 'push' && !client.selfMuted && (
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
            {!isStoryteller &&
              voice.squareMuted &&
              own?.id === SQUARE_CHANNEL_ID &&
              ' It is night: the square is silent.'}
          </p>
          {(inputs.length > 1 || outputs.length > 1) && (
            <div className="flex flex-wrap gap-2">
              {inputs.length > 1 && (
                <select
                  className={`${inputClass} min-w-0 flex-1 py-1 text-xs`}
                  aria-label="Microphone"
                  value={client.inputDeviceId ?? ''}
                  onChange={(e) => controller.setInputDevice(e.target.value || undefined)}
                >
                  <option value="">Default microphone</option>
                  {inputs.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || 'Microphone'}
                    </option>
                  ))}
                </select>
              )}
              {outputs.length > 1 && (
                <select
                  className={`${inputClass} min-w-0 flex-1 py-1 text-xs`}
                  aria-label="Speaker"
                  value={client.outputDeviceId ?? ''}
                  onChange={(e) => controller.setOutputDevice(e.target.value || undefined)}
                >
                  <option value="">Default speaker</option>
                  {outputs.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || 'Speaker'}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>
      )}
      {videoOffered && (
        <div className="flex flex-col gap-2" aria-label="Camera" role="group">
          {voice.videoAllowed ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                className={smallButton}
                variant={client.cameraOn ? 'danger' : 'secondary'}
                aria-pressed={client.cameraOn}
                disabled={client.cameraStarting}
                onClick={() =>
                  client.cameraOn ? controller.stopCamera() : controller.startCamera()
                }
              >
                {client.cameraOn
                  ? 'Turn camera off'
                  : client.cameraStarting
                    ? 'Starting camera…'
                    : 'Turn camera on'}
              </Button>
              {cameras.length > 1 && (
                <select
                  className={`${inputClass} min-w-0 flex-1 py-1 text-xs`}
                  aria-label="Camera device"
                  value={client.cameraDeviceId ?? ''}
                  onChange={(e) => controller.setCameraDevice(e.target.value || undefined)}
                >
                  <option value="">Default camera</option>
                  {cameras.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || 'Camera'}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-500">The storyteller has turned off video.</p>
          )}
          {client.localVideo && (
            <VideoTile
              track={client.localVideo}
              label="Your camera"
              mirrored
              className="aspect-video w-40 rounded-md"
            />
          )}
        </div>
      )}
      <ErrorMessage>{client.error}</ErrorMessage>

      {own && own.id !== SQUARE_CHANNEL_ID && !isStoryteller && (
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
        <ul aria-label="Whisper invites" className="flex flex-col gap-1 text-sm">
          {incoming.map((invite) => (
            <li key={invite.id} className="flex flex-wrap items-center gap-2">
              <span className="flex-1 text-slate-200">
                {nameOf(invite.fromId)} wants to talk privately.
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
        <ul aria-label="Pending invites" className="flex flex-col gap-1 text-xs text-slate-400">
          {[...outgoing, ...otherInvites].map((invite) => (
            <li key={invite.id} className="flex items-center gap-2">
              <span className="flex-1">
                {invite.fromId === selfId
                  ? `Waiting for ${nameOf(invite.toId)}…`
                  : `${nameOf(invite.fromId)} invited ${nameOf(invite.toId)}`}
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

      <ol className="flex flex-col gap-2" aria-label="Voice channels">
        {voice.channels.map((channel) => {
          const label = channelLabel(channel, channelIndex(channel));
          return (
            <li key={channel.id} aria-label={label}>
              <h3 className="text-xs font-semibold text-slate-300">
                {label}
                {channel.id === SQUARE_CHANNEL_ID && voice.squareMuted && (
                  <span className="ml-1 font-normal text-slate-500">(night: silent)</span>
                )}
                {own?.id === channel.id && (
                  <span className="ml-1 font-normal text-indigo-300">· you are here</span>
                )}
              </h3>
              <ul className="mt-1 flex flex-col gap-1">
                {channel.memberIds.length === 0 && (
                  <li className="text-xs text-slate-500">Nobody here.</li>
                )}
                {channel.memberIds.map((id) => (
                  <li key={id} className="flex flex-wrap items-center gap-2 text-sm">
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
                    {connected && id !== selfId && client.hearing.includes(id) && (
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        className="w-16"
                        aria-label={`Volume of ${nameOf(id)}`}
                        value={client.volumes[id] ?? 1}
                        onChange={(e) => controller.setVolume(id, Number(e.target.value))}
                      />
                    )}
                    {isStoryteller && id !== selfId && (
                      <StorytellerMemberControls
                        playerId={id}
                        name={nameOf(id)}
                        channelId={channel.id}
                        whispers={whispers}
                        muted={muted.has(id)}
                        isPrivate={privateIds.has(id)}
                        busy={busy}
                        onMute={(m) => void run(() => actions.setMuted(id, m))}
                        onMove={(target) => void run(() => actions.move(id, target))}
                        onTalk={() =>
                          void run(() =>
                            actions.talk(
                              privateIds.has(id)
                                ? [...privateIds].filter((p) => p !== id)
                                : [...privateIds, id],
                            ),
                          )
                        }
                      />
                    )}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>

      {canWhisper && invitable.length > 0 && (
        <fieldset className="flex flex-col gap-1 rounded-md border border-slate-800 p-2">
          <legend className="px-1 text-xs text-slate-400">Talk privately with…</legend>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {invitable.map((p) => (
              <label key={p.id} className="flex items-center gap-1 text-sm text-slate-200">
                <input
                  type="checkbox"
                  checked={pickedValid.includes(p.id)}
                  onChange={(e) =>
                    setPicked((prev) =>
                      e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id),
                    )
                  }
                />
                {p.name}
              </label>
            ))}
          </div>
          <Button
            className={smallButton}
            disabled={busy || pickedValid.length === 0}
            onClick={() =>
              void run(async () => {
                const res = await actions.invite(pickedValid);
                if (res.ok) setPicked([]);
                return res;
              })
            }
          >
            Invite to whisper
          </Button>
        </fieldset>
      )}
      {!isStoryteller && !voice.whispersAllowed && (
        <p className="text-xs text-slate-500">The storyteller has disabled whispers.</p>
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
              checked={voice.whispersAllowed}
              disabled={busy}
              onChange={(e) => void run(() => actions.setWhispersAllowed(e.target.checked))}
            />
            Allow whispers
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

function StorytellerMemberControls({
  playerId,
  name,
  channelId,
  whispers,
  muted,
  isPrivate,
  busy,
  onMute,
  onMove,
  onTalk,
}: {
  playerId: string;
  name: string;
  channelId: string;
  whispers: VoiceChannelView[];
  muted: boolean;
  isPrivate: boolean;
  busy: boolean;
  onMute: (muted: boolean) => void;
  onMove: (channelId: string) => void;
  onTalk: () => void;
}) {
  return (
    <span className="flex items-center gap-1" data-testid={`voice-controls-${playerId}`}>
      <Button
        className="px-2 py-0.5 text-xs"
        variant="secondary"
        disabled={busy}
        aria-label={
          isPrivate ? `Stop talking privately with ${name}` : `Talk privately with ${name}`
        }
        onClick={onTalk}
      >
        {isPrivate ? 'Release' : 'Talk'}
      </Button>
      <Button
        className="px-2 py-0.5 text-xs"
        variant={muted ? 'danger' : 'secondary'}
        disabled={busy}
        aria-label={muted ? `Unmute ${name}` : `Mute ${name}`}
        onClick={() => onMute(!muted)}
      >
        {muted ? 'Unmute' : 'Mute'}
      </Button>
      <select
        className={`${inputClass} px-1 py-0.5 text-xs`}
        aria-label={`Move ${name}`}
        value={channelId}
        disabled={busy}
        onChange={(e) => onMove(e.target.value)}
      >
        <option value={SQUARE_CHANNEL_ID}>Square</option>
        <option value={STORYTELLER_CHANNEL_ID}>Storyteller</option>
        {whispers.map((w, i) => (
          <option key={w.id} value={w.id}>
            Whisper {i + 1}
          </option>
        ))}
      </select>
    </span>
  );
}

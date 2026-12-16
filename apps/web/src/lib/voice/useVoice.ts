import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ConnectionStatus, VoiceSignal } from '../useRoomConnection.js';
import {
  VoiceClient,
  type TalkMode,
  type VoiceClientDeps,
  type VoiceClientState,
} from './voice-client.js';

export interface VoiceController {
  state: VoiceClientState;
  join: () => void;
  leave: () => void;
  setSelfMuted: (muted: boolean) => void;
  setDeafened: (deafened: boolean) => void;
  setMode: (mode: TalkMode) => void;
  setPushing: (pushing: boolean) => void;
  setVolume: (speakerId: string, volume: number) => void;
  setInputDevice: (deviceId: string | undefined) => void;
  setOutputDevice: (deviceId: string | undefined) => void;
  startCamera: () => void;
  stopCamera: () => void;
  setCameraDevice: (deviceId: string | undefined) => void;
  /** See {@link VoiceClient.reportTile}. */
  reportTile: (tileId: string, consumerId: string | undefined, height?: number) => void;
}

/** Room-wide video settings from the room state. */
export interface VideoPolicy {
  /** The server supports video. */
  available: boolean;
  /** The storyteller allows video in the room. */
  allowed: boolean;
}

/** Holding this key talks in push-to-talk mode. */
export const PUSH_TO_TALK_CODE = 'KeyV';

const joinedKey = (roomCode: string) => `townsquare.voice.joined.${roomCode}`;

function rememberJoined(roomCode: string, joined: boolean): void {
  try {
    if (joined) localStorage.setItem(joinedKey(roomCode), '1');
    else localStorage.removeItem(joinedKey(roomCode));
  } catch {
    // Without storage we simply don't rejoin automatically.
  }
}

function wasJoined(roomCode: string): boolean {
  try {
    return localStorage.getItem(joinedKey(roomCode)) === '1';
  } catch {
    return false;
  }
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/**
 * Voice for one room connection. Rejoins automatically after a reconnect (or reload) if the
 * user was in voice before.
 */
export function useVoice(
  roomCode: string,
  status: ConnectionStatus,
  signal: VoiceSignal,
  available: boolean,
  video: VideoPolicy = { available: false, allowed: false },
  deps?: VoiceClientDeps,
): VoiceController {
  const [client] = useState(() => new VoiceClient(signal, deps));
  useEffect(() => () => client.dispose(), [client]);

  const state = useSyncExternalStore(
    (listener) => client.onChange(listener),
    () => client.getState(),
  );

  useEffect(() => {
    if (status !== 'connected') {
      // The server drops our media when the socket goes away.
      client.teardown();
      return;
    }
    if (available && wasJoined(roomCode) && client.getState().status === 'idle') {
      void client.join();
    }
  }, [client, status, available, roomCode]);

  const videoUsable = video.available && video.allowed;
  useEffect(() => client.setVideoAllowed(videoUsable), [client, videoUsable]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const update = () => client.setPageVisible(document.visibilityState !== 'hidden');
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [client]);

  useEffect(() => {
    if (state.status === 'idle' || state.mode !== 'push') return;
    const down = (e: KeyboardEvent) => {
      if (e.code !== PUSH_TO_TALK_CODE || e.repeat || isTyping(e.target)) return;
      client.setPushing(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === PUSH_TO_TALK_CODE) client.setPushing(false);
    };
    const release = () => client.setPushing(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', release);
    };
  }, [client, state.status, state.mode]);

  return useMemo(
    () => ({
      state,
      join: () => {
        rememberJoined(roomCode, true);
        void client.join();
      },
      leave: () => {
        rememberJoined(roomCode, false);
        void client.leave();
      },
      setSelfMuted: (muted) => client.setSelfMuted(muted),
      setDeafened: (deafened) => client.setDeafened(deafened),
      setMode: (mode) => client.setMode(mode),
      setPushing: (pushing) => client.setPushing(pushing),
      setVolume: (speakerId, volume) => client.setVolume(speakerId, volume),
      setInputDevice: (deviceId) => void client.setInputDevice(deviceId),
      setOutputDevice: (deviceId) => void client.setOutputDevice(deviceId),
      startCamera: () => void client.startCamera(),
      stopCamera: () => void client.stopCamera(),
      setCameraDevice: (deviceId) => void client.setCameraDevice(deviceId),
      reportTile: (tileId, consumerId, height) => client.reportTile(tileId, consumerId, height),
    }),
    [client, state, roomCode],
  );
}

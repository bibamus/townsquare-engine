import { vi } from 'vitest';
import { SQUARE_CHANNEL_ID, type GameView, type VoiceView } from '@townsquare/shared';
import type { VoiceController } from '../lib/voice/useVoice.js';
import type { VoiceClientState } from '../lib/voice/voice-client.js';

/** A game view before the game has started. */
export function gameView(overrides: Partial<GameView> = {}): GameView {
  return {
    phase: 'setup',
    nightNumber: 0,
    dayNumber: 0,
    nominations: [],
    block: null,
    voteThreshold: 0,
    votesNeeded: 0,
    info: [],
    speakQueue: [],
    ...overrides,
  };
}

/** Voice with everyone (`memberIds`) in the square and nobody connected. */
export function voiceView(memberIds: string[] = [], overrides: Partial<VoiceView> = {}): VoiceView {
  return {
    available: true,
    channels: [{ id: SQUARE_CHANNEL_ID, kind: 'square', memberIds }],
    invites: [],
    privateCallsAllowed: true,
    mutedIds: [],
    joinedIds: [],
    videoAvailable: false,
    videoAllowed: true,
    cameraIds: [],
    ...overrides,
  };
}

export function voiceController(state: Partial<VoiceClientState> = {}): VoiceController {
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

import { SQUARE_CHANNEL_ID, type GameView, type VoiceView } from '@townsquare/shared';

/** A game view before the game has started. */
export function gameView(overrides: Partial<GameView> = {}): GameView {
  return {
    phase: 'setup',
    nightNumber: 0,
    dayNumber: 0,
    nominations: [],
    block: null,
    voteThreshold: 0,
    info: [],
    ...overrides,
  };
}

/** Voice with everyone (`memberIds`) in the square and nobody connected. */
export function voiceView(memberIds: string[] = [], overrides: Partial<VoiceView> = {}): VoiceView {
  return {
    available: true,
    channels: [{ id: SQUARE_CHANNEL_ID, kind: 'square', memberIds }],
    invites: [],
    whispersAllowed: true,
    squareMuted: false,
    mutedIds: [],
    joinedIds: [],
    videoAvailable: false,
    videoAllowed: true,
    cameraIds: [],
    ...overrides,
  };
}

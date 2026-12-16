/** Everyone starts in the town square. */
export const SQUARE_CHANNEL_ID = 'square';
/** The storyteller's private channel (1:1 or a small group, e.g. at night). */
export const STORYTELLER_CHANNEL_ID = 'storyteller';
/** Whisper channel IDs start with this prefix. */
export const WHISPER_CHANNEL_PREFIX = 'w-';

export type VoiceChannelKind = 'square' | 'storyteller' | 'whisper';

export function voiceChannelKind(channelId: string): VoiceChannelKind {
  if (channelId === SQUARE_CHANNEL_ID) return 'square';
  if (channelId === STORYTELLER_CHANNEL_ID) return 'storyteller';
  return 'whisper';
}

export interface VoiceChannelView {
  id: string;
  kind: VoiceChannelKind;
  /** Who is in the channel (public: everyone can see who walked away to talk). */
  memberIds: string[];
}

/** A pending request to join a private whisper conversation. */
export interface VoiceInviteView {
  id: string;
  fromId: string;
  toId: string;
}

export interface VoiceView {
  /** The voice server is running; without it only the channel bookkeeping works. */
  available: boolean;
  /** The square first, then the storyteller channel and whispers. */
  channels: VoiceChannelView[];
  /** Players: invites they sent or received. Storyteller: every invite. */
  invites: VoiceInviteView[];
  whispersAllowed: boolean;
  /** Night: players in the square can neither talk nor hear each other (only the storyteller). */
  squareMuted: boolean;
  /** Participants muted by the storyteller. */
  mutedIds: string[];
  /** Participants currently connected to voice. */
  joinedIds: string[];
  /** The server supports camera video (and the voice server is running). */
  videoAvailable: boolean;
  /** The storyteller allows cameras in this room. */
  videoAllowed: boolean;
  /** Participants currently sending camera video. */
  cameraIds: string[];
}

export interface VoiceRules {
  storytellerId: string;
  channelOf(participantId: string): string | undefined;
  isMuted(participantId: string): boolean;
  squareMuted: boolean;
}

/**
 * Whether `listenerId` may hear `speakerId`. The server only routes audio (and speaking
 * indicators) between participants for whom this holds.
 */
export function canHearInVoice(rules: VoiceRules, listenerId: string, speakerId: string): boolean {
  if (listenerId === speakerId) return false;
  const channel = rules.channelOf(speakerId);
  if (channel === undefined || channel !== rules.channelOf(listenerId)) return false;
  if (speakerId === rules.storytellerId) return true;
  if (rules.isMuted(speakerId)) return false;
  return !(channel === SQUARE_CHANNEL_ID && rules.squareMuted);
}

/**
 * Whether `viewerId` may see the camera of `senderId`: the same channel rules as audio, except
 * that a storyteller mute only silences the microphone. The square at night stays dark between
 * players.
 */
export function canSeeInVoice(rules: VoiceRules, viewerId: string, senderId: string): boolean {
  if (viewerId === senderId) return false;
  const channel = rules.channelOf(senderId);
  if (channel === undefined || channel !== rules.channelOf(viewerId)) return false;
  if (senderId === rules.storytellerId) return true;
  return !(channel === SQUARE_CHANNEL_ID && rules.squareMuted);
}

/** {@link VoiceRules} as seen by a client. */
export function voiceRulesFromView(view: VoiceView, storytellerId: string): VoiceRules {
  const channels = new Map<string, string>();
  for (const channel of view.channels) {
    for (const id of channel.memberIds) channels.set(id, channel.id);
  }
  const muted = new Set(view.mutedIds);
  return {
    storytellerId,
    channelOf: (id) => channels.get(id),
    isMuted: (id) => muted.has(id),
    squareMuted: view.squareMuted,
  };
}

/** A TURN/STUN server for `RTCPeerConnection` (`RTCIceServer`). */
export interface VoiceIceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/** Parameters of a server-side WebRTC transport (mediasoup `TransportOptions`). */
export interface VoiceTransportOptions {
  id: string;
  iceParameters: unknown;
  iceCandidates: unknown[];
  dtlsParameters: unknown;
}

/** Response of `voice:join`. */
export interface VoiceJoinResponse {
  routerRtpCapabilities: unknown;
  iceServers: VoiceIceServer[];
  sendTransport: VoiceTransportOptions;
  recvTransport: VoiceTransportOptions;
  /** Camera video settings; `null` when the server runs without video. */
  video: VoiceVideoOptions | null;
}

export interface VoiceVideoOptions {
  /** Upper limit for the sum of all simulcast layers of one camera, in bit/s. */
  maxBitrate: number;
}

export type VoiceMediaKind = 'audio' | 'video';

/** Audio or camera video of one participant, routed to the receiving participant. */
export interface VoiceConsumerInfo {
  id: string;
  producerId: string;
  speakerId: string;
  kind: VoiceMediaKind;
  rtpParameters: unknown;
}

/** Largest video tile height a client may report (`voice:setVideoTile`). */
export const VIDEO_TILE_MAX_HEIGHT = 4320;

export type VoiceEndReason = 'replaced' | 'unavailable';

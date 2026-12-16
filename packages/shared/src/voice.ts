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
}

/** Audio of one speaker, routed to the receiving participant. */
export interface VoiceConsumerInfo {
  id: string;
  producerId: string;
  speakerId: string;
  kind: 'audio';
  rtpParameters: unknown;
}

export type VoiceEndReason = 'replaced' | 'unavailable';

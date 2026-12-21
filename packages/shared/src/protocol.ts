import { z } from 'zod';
import { CHAT_TEXT_MAX_LENGTH, type ChatMessage } from './chat.js';
import { INFO_TEXT_MAX_LENGTH, VOTE_SECONDS_MAX, VOTE_SECONDS_MIN } from './game.js';
import { REMINDER_TEXT_MAX_LENGTH } from './grimoire.js';
import type { ErrorBody, RoomState } from './rooms.js';
import {
  VIDEO_TILE_MAX_HEIGHT,
  type VoiceConsumerInfo,
  type VoiceEndReason,
  type VoiceJoinResponse,
} from './voice.js';

const idSchema = z.string().min(1).max(100);
const seatIdSchema = idSchema;

export const kickPayloadSchema = z.object({ playerId: idSchema });
export type KickPayload = z.infer<typeof kickPayloadSchema>;

/** Script / library contents are validated in depth by the resolver. */
export const loadScriptPayloadSchema = z.object({ script: z.unknown() });
export const loadEditionPayloadSchema = z.object({ editionId: z.string().min(1).max(100) });
export const roomLibraryPayloadSchema = z.object({ library: z.unknown().nullable() });
export const reorderSeatsPayloadSchema = z.object({
  seatIds: z.array(seatIdSchema).max(200),
});
export const assignRolePayloadSchema = z.object({
  seatId: seatIdSchema,
  roleId: z.string().min(1).max(100).nullable(),
});
export const setTokensPayloadSchema = z.object({
  roleIds: z.array(z.string().min(1).max(100)).max(50),
});
export const setBagPayloadSchema = z.object({
  roleIds: z.array(z.string().min(1).max(100)).max(50),
});
export const exportScriptPayloadSchema = z.object({
  mode: z.enum(['original', 'full']).optional(),
  strict: z.boolean().optional(),
});

export const setAlivePayloadSchema = z.object({ seatId: seatIdSchema, alive: z.boolean() });
export const setStatusPayloadSchema = z.object({
  seatId: seatIdSchema,
  drunk: z.boolean().optional(),
  poisoned: z.boolean().optional(),
});
export const setAlignmentPayloadSchema = z.object({
  seatId: seatIdSchema,
  alignment: z.enum(['good', 'evil']).nullable(),
});
export const addReminderPayloadSchema = z.object({
  seatId: seatIdSchema,
  /** `null` for a custom note. */
  roleId: z.string().min(1).max(100).nullable(),
  text: z.string().trim().min(1).max(REMINDER_TEXT_MAX_LENGTH),
});
export const removeReminderPayloadSchema = z.object({
  seatId: seatIdSchema,
  reminderId: z.string().min(1).max(100),
});
export const setGhostVotePayloadSchema = z.object({ seatId: seatIdSchema, used: z.boolean() });

// Player notes (same shapes as the grimoire's reminder payloads).
export const setPendingDeathPayloadSchema = z.object({
  seatId: seatIdSchema,
  pending: z.boolean(),
});
export const setNoteRolePayloadSchema = z.object({
  seatId: seatIdSchema,
  /** `null` clears the guess. */
  roleId: z.string().min(1).max(100).nullable(),
});

// Game flow
export const endGamePayloadSchema = z.object({ winner: z.enum(['good', 'evil']).nullable() });
export const sendInfoPayloadSchema = z.object({
  playerIds: z.array(idSchema).min(1).max(50),
  kind: z.enum(['text', 'role', 'card', 'grimoire']),
  text: z.string().trim().max(INFO_TEXT_MAX_LENGTH).optional(),
  roleIds: z.array(idSchema).max(10).optional(),
  alignment: z.enum(['good', 'evil']).optional(),
  seatIds: z.array(seatIdSchema).max(20).optional(),
});
export const nominatePayloadSchema = z.object({
  /** Storyteller only: nominate on behalf of this seat. Players always nominate as themselves. */
  nominatorSeatId: seatIdSchema.optional(),
  nomineeSeatId: seatIdSchema,
});
export const nominationIdPayloadSchema = z.object({ nominationId: idSchema });
export const startVotePayloadSchema = z.object({
  nominationId: idSchema,
  hidden: z.boolean().optional(),
  secondsPerSeat: z.number().min(VOTE_SECONDS_MIN).max(VOTE_SECONDS_MAX).optional(),
});
export const setMultiplierPayloadSchema = z.object({
  nominationId: idSchema,
  seatId: seatIdSchema,
  multiplier: z.number().int().min(-10).max(10),
});
export const setHandPayloadSchema = z.object({
  raised: z.boolean(),
  /** Storyteller only: set the hand of this seat. */
  seatId: seatIdSchema.optional(),
});
export const executePayloadSchema = z.object({ seatId: seatIdSchema.nullable() });
export const setSpeakHandPayloadSchema = z.object({
  raised: z.boolean(),
  /** Storyteller only: lower this player's hand. */
  playerId: idSchema.optional(),
});

// Chat
export const sendChatPayloadSchema = z.object({
  text: z.string().trim().min(1).max(CHAT_TEXT_MAX_LENGTH),
  /** Whisper to this participant; omitted for the public town chat. */
  recipientId: idSchema.optional(),
});
export type SendChatPayload = z.infer<typeof sendChatPayloadSchema>;

// Voice. mediasoup parameters are validated by mediasoup itself.
const mediaParamsSchema = z.record(z.string(), z.unknown());
export const voiceReadyPayloadSchema = z.object({ rtpCapabilities: mediaParamsSchema });
export const voiceConnectTransportPayloadSchema = z.object({
  transportId: idSchema,
  dtlsParameters: mediaParamsSchema,
});
const mediaKindSchema = z.enum(['audio', 'video']);
export const voiceProducePayloadSchema = z.object({
  rtpParameters: mediaParamsSchema,
  paused: z.boolean().optional(),
  /** Defaults to `audio` (the microphone). */
  kind: mediaKindSchema.optional(),
});
export const voiceSetPausedPayloadSchema = z.object({
  paused: z.boolean(),
  kind: mediaKindSchema.optional(),
});
export const voiceSetVideoTilePayloadSchema = z.object({
  consumerId: idSchema,
  /** Height of the largest tile showing this video in CSS pixels; `0` while it is not visible. */
  height: z.number().int().min(0).max(VIDEO_TILE_MAX_HEIGHT),
});
export const voiceTransportPayloadSchema = z.object({ transportId: idSchema });
export const voiceInvitePayloadSchema = z.object({
  playerIds: z.array(idSchema).min(1).max(20),
});
export const voiceRespondInvitePayloadSchema = z.object({
  inviteId: idSchema,
  accept: z.boolean(),
});
export const voiceInviteIdPayloadSchema = z.object({ inviteId: idSchema });
export const voiceTalkPayloadSchema = z.object({ playerIds: z.array(idSchema).max(50) });
export const voiceMovePayloadSchema = z.object({ playerId: idSchema, channelId: idSchema });
export const voiceJoinCallPayloadSchema = z.object({ channelId: idSchema });
export const voiceSetMutedPayloadSchema = z.object({ playerId: idSchema, muted: z.boolean() });
export const voiceMuteAllPayloadSchema = z.object({ muted: z.boolean() });
export const voiceSetPrivateCallsAllowedPayloadSchema = z.object({ allowed: z.boolean() });
export const voiceSetVideoAllowedPayloadSchema = z.object({ allowed: z.boolean() });

export type VoiceReadyPayload = z.infer<typeof voiceReadyPayloadSchema>;
export type VoiceConnectTransportPayload = z.infer<typeof voiceConnectTransportPayloadSchema>;
export type VoiceProducePayload = z.infer<typeof voiceProducePayloadSchema>;
export type VoiceSetVideoTilePayload = z.infer<typeof voiceSetVideoTilePayloadSchema>;
export type VoiceInvitePayload = z.infer<typeof voiceInvitePayloadSchema>;
export type VoiceRespondInvitePayload = z.infer<typeof voiceRespondInvitePayloadSchema>;
export type VoiceTalkPayload = z.infer<typeof voiceTalkPayloadSchema>;
export type VoiceMovePayload = z.infer<typeof voiceMovePayloadSchema>;
export type VoiceSetMutedPayload = z.infer<typeof voiceSetMutedPayloadSchema>;

export type SetGhostVotePayload = z.infer<typeof setGhostVotePayloadSchema>;
export type EndGamePayload = z.infer<typeof endGamePayloadSchema>;
export type SendInfoPayload = z.infer<typeof sendInfoPayloadSchema>;
export type NominatePayload = z.infer<typeof nominatePayloadSchema>;
export type StartVotePayload = z.infer<typeof startVotePayloadSchema>;
export type SetMultiplierPayload = z.infer<typeof setMultiplierPayloadSchema>;
export type SetHandPayload = z.infer<typeof setHandPayloadSchema>;
export type SetSpeakHandPayload = z.infer<typeof setSpeakHandPayloadSchema>;

export type SetAlivePayload = z.infer<typeof setAlivePayloadSchema>;
export type SetStatusPayload = z.infer<typeof setStatusPayloadSchema>;
export type SetAlignmentPayload = z.infer<typeof setAlignmentPayloadSchema>;
export type AddReminderPayload = z.infer<typeof addReminderPayloadSchema>;
export type RemoveReminderPayload = z.infer<typeof removeReminderPayloadSchema>;
export type SetNoteRolePayload = z.infer<typeof setNoteRolePayloadSchema>;
export type SetPendingDeathPayload = z.infer<typeof setPendingDeathPayloadSchema>;

export type LoadScriptPayload = z.infer<typeof loadScriptPayloadSchema>;
export type LoadEditionPayload = z.infer<typeof loadEditionPayloadSchema>;
export type RoomLibraryPayload = z.infer<typeof roomLibraryPayloadSchema>;
export type ReorderSeatsPayload = z.infer<typeof reorderSeatsPayloadSchema>;
export type AssignRolePayload = z.infer<typeof assignRolePayloadSchema>;
export type SetTokensPayload = z.infer<typeof setTokensPayloadSchema>;
export type SetBagPayload = z.infer<typeof setBagPayloadSchema>;
export type ExportScriptPayload = z.infer<typeof exportScriptPayloadSchema>;

export type AckResponse<T = undefined> =
  | ({ ok: true } & (T extends undefined ? { data?: undefined } : { data: T }))
  | { ok: false; error: ErrorBody };
export type Ack<T = undefined> = (response: AckResponse<T>) => void;

/**
 * `expired`: the server closed the room after a period of inactivity or at its maximum age.
 * `replaced`: the participant connected again (e.g. in another tab); only one connection stays.
 */
export type SessionEndReason = 'kicked' | 'left' | 'room_closed' | 'expired' | 'replaced';

/** Sent in the Socket.IO handshake (`auth` option). */
export interface SocketAuth {
  sessionToken: string;
}

/** Error message of the `connect_error` event when the session token is rejected. */
export const INVALID_SESSION_ERROR = 'INVALID_SESSION';

export interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'session:ended': (payload: { reason: SessionEndReason }) => void;
  /** Sent on connect: every chat message the participant may see, oldest first. */
  'chat:history': (messages: ChatMessage[]) => void;
  /** A new public message, or a whisper the participant may see. */
  'chat:message': (message: ChatMessage) => void;

  /** Audio or camera video of a participant the receiver may now hear / see. */
  'voice:consumer': (consumer: VoiceConsumerInfo) => void;
  /** The participant may no longer hear / see this consumer's sender (or the sender stopped). */
  'voice:consumerClosed': (payload: { consumerId: string }) => void;
  /** Audible participants who are currently speaking (the own ID included). */
  'voice:speaking': (payload: { playerIds: string[] }) => void;
  /** The voice session of this socket ended (the client rejoins while voice is available). */
  'voice:ended': (payload: { reason: VoiceEndReason }) => void;
}

export interface ClientToServerEvents {
  /** Leave the room; if the storyteller leaves, the room is closed. */
  'room:leave': (ack: Ack) => void;
  /** Storyteller only. */
  'room:kick': (payload: KickPayload, ack: Ack) => void;

  // Game setup — storyteller only.
  /** Load a script (botc.app / Script Tool JSON, already parsed). */
  'setup:loadScript': (payload: LoadScriptPayload, ack: Ack) => void;
  /** Load an edition from the role libraries as the script. */
  'setup:loadEdition': (payload: LoadEditionPayload, ack: Ack) => void;
  /** Set (or clear with `null`) the per-room role library. */
  'setup:setRoomLibrary': (payload: RoomLibraryPayload, ack: Ack) => void;
  /** Full new seating order (a permutation of the current seat IDs). */
  'setup:reorderSeats': (payload: ReorderSeatsPayload, ack: Ack) => void;
  'setup:assignRole': (payload: AssignRolePayload, ack: Ack) => void;
  /** Randomly fill the bag to match the setup table and deal it out in one step. */
  'setup:randomize': (ack: Ack) => void;
  /** Characters in the bag (townsfolk, outsiders, minions, demons; duplicates allowed). */
  'setup:setBag': (payload: SetBagPayload, ack: Ack) => void;
  /** Replace the bag with a random selection that matches the setup table. */
  'setup:fillBag': (ack: Ack) => void;
  /** Hand the bag out to the non-traveller seats in random order (sizes must match). */
  'setup:dealBag': (ack: Ack) => void;
  /** Fabled / loric tokens in play. */
  'setup:setTokens': (payload: SetTokensPayload, ack: Ack) => void;
  'setup:exportScript': (payload: ExportScriptPayload, ack: Ack<unknown[]>) => void;

  // Grimoire — storyteller only.
  'grimoire:setAlive': (payload: SetAlivePayload, ack: Ack) => void;
  /** Drunk / poisoned markers; omitted fields are unchanged. */
  'grimoire:setStatus': (payload: SetStatusPayload, ack: Ack) => void;
  /** Override the seat's alignment (`null` = team default). */
  'grimoire:setAlignment': (payload: SetAlignmentPayload, ack: Ack) => void;
  'grimoire:addReminder': (payload: AddReminderPayload, ack: Ack) => void;
  'grimoire:removeReminder': (payload: RemoveReminderPayload, ack: Ack) => void;
  /** Mark a ghost vote as spent / returned. */
  'grimoire:setGhostVote': (payload: SetGhostVotePayload, ack: Ack) => void;
  /** Return every spent ghost vote (`ability`/`ghost-votes`). */
  'grimoire:restoreGhostVotes': (ack: Ack) => void;
  /** At night: mark a living seat to die when the day begins; nobody else sees it until then. */
  'grimoire:setPendingDeath': (payload: SetPendingDeathPayload, ack: Ack) => void;

  // Notes — players only; private to the player who writes them.
  /** The character the player suspects on a seat (`null` clears it). */
  'notes:setRole': (payload: SetNoteRolePayload, ack: Ack) => void;
  'notes:addReminder': (payload: AddReminderPayload, ack: Ack) => void;
  'notes:removeReminder': (payload: RemoveReminderPayload, ack: Ack) => void;

  // Game flow — storyteller only.
  /** Setup → first night. Every seat needs a character. */
  'game:start': (ack: Ack) => void;
  /** Night → day, day → next night. */
  'game:advance': (ack: Ack) => void;
  /** End the game and reveal the grimoire to everyone. */
  'game:end': (payload: EndGamePayload, ack: Ack) => void;
  /** Back to setup for a new game (keeps script, seats and characters). */
  'game:reset': (ack: Ack) => void;
  /** Private information for one or more players. */
  'info:send': (payload: SendInfoPayload, ack: Ack) => void;
  /** Show every seated player their character (`ability`/`distribute-roles`). */
  'info:distributeRoles': (ack: Ack) => void;

  // Day.
  /** Players nominate as themselves; the storyteller on behalf of any seat. */
  'nomination:create': (payload: NominatePayload, ack: Ack) => void;
  /** Storyteller only: remove a nomination (stops its vote). */
  'nomination:cancel': (payload: { nominationId: string }, ack: Ack) => void;
  /** Storyteller only: start the clock hand. */
  'vote:start': (payload: StartVotePayload, ack: Ack) => void;
  /** Storyteller only: weight of a seat's vote for one nomination. */
  'vote:setMultiplier': (payload: SetMultiplierPayload, ack: Ack) => void;
  /** Raise / lower the own hand (storyteller: any seat) before the clock hand passes. */
  'vote:setHand': (payload: SetHandPayload, ack: Ack) => void;
  /** Storyteller only: execute a seat (`null` = nobody is executed today). */
  'day:execute': (payload: { seatId: string | null }, ack: Ack) => void;

  // Asking to speak — any phase.
  /** Players raise / lower their own hand; the storyteller can only lower someone's. */
  'speak:setHand': (payload: SetSpeakHandPayload, ack: Ack) => void;
  /** Storyteller only: lower every hand. */
  'speak:clear': (ack: Ack) => void;

  // Chat — everyone.
  /** Post to the town chat, or whisper to one participant (the storyteller can read it). */
  'chat:send': (payload: SendChatPayload, ack: Ack) => void;

  // Voice media — everyone. Join, then `ready` with the device capabilities to receive audio.
  'voice:join': (ack: Ack<VoiceJoinResponse>) => void;
  'voice:ready': (payload: VoiceReadyPayload, ack: Ack) => void;
  'voice:connectTransport': (payload: VoiceConnectTransportPayload, ack: Ack) => void;
  /**
   * Send the own microphone or camera (one producer per kind). Video needs the server to
   * support it and the storyteller to allow it in the room.
   */
  'voice:produce': (payload: VoiceProducePayload, ack: Ack<{ id: string }>) => void;
  /** Push-to-talk / self mute (`kind` defaults to `audio`). */
  'voice:setPaused': (payload: { paused: boolean; kind?: 'audio' | 'video' }, ack: Ack) => void;
  /** Turn the own camera off (closes the video producer). */
  'voice:stopVideo': (ack: Ack) => void;
  /** How large a received video is shown; the server picks the simulcast layer from it. */
  'voice:setVideoTile': (payload: VoiceSetVideoTilePayload, ack: Ack) => void;
  'voice:restartIce': (
    payload: { transportId: string },
    ack: Ack<{ iceParameters: unknown }>,
  ) => void;
  'voice:leave': (ack: Ack) => void;

  // Voice channels — players and the storyteller.
  /** Invite participants to a private call (into the own call, if in one). */
  'voice:invite': (payload: VoiceInvitePayload, ack: Ack) => void;
  'voice:respondInvite': (payload: VoiceRespondInvitePayload, ack: Ack) => void;
  'voice:cancelInvite': (payload: { inviteId: string }, ack: Ack) => void;
  /** Leave a private call / the storyteller channel. */
  'voice:returnToSquare': (ack: Ack) => void;

  // Voice channels — storyteller only.
  /** Join an open private call without an invite. */
  'voice:joinCall': (payload: { channelId: string }, ack: Ack) => void;
  /** Talk privately to these players (replaces the group; `[]` returns to the square). */
  'voice:talk': (payload: VoiceTalkPayload, ack: Ack) => void;
  /** Move a player to the square, the storyteller channel or an existing private call. */
  'voice:move': (payload: VoiceMovePayload, ack: Ack) => void;
  'voice:setMuted': (payload: VoiceSetMutedPayload, ack: Ack) => void;
  /** Mute / unmute every player. */
  'voice:muteAll': (payload: { muted: boolean }, ack: Ack) => void;
  /** Close every private call and the storyteller channel. */
  'voice:returnAll': (ack: Ack) => void;
  /** Allow / forbid private calls; forbidding closes every open call. */
  'voice:setPrivateCallsAllowed': (payload: { allowed: boolean }, ack: Ack) => void;
  /** Allow / forbid cameras in the room; forbidding turns every camera off. */
  'voice:setVideoAllowed': (payload: { allowed: boolean }, ack: Ack) => void;
}

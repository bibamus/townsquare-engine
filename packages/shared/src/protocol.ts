import { z } from 'zod';
import { CHAT_TEXT_MAX_LENGTH, type ChatMessage } from './chat.js';
import { INFO_TEXT_MAX_LENGTH, VOTE_SECONDS_MAX, VOTE_SECONDS_MIN } from './game.js';
import { REMINDER_TEXT_MAX_LENGTH } from './grimoire.js';
import type { ErrorBody, RoomState } from './rooms.js';

export const kickPayloadSchema = z.object({ playerId: z.string().min(1) });
export type KickPayload = z.infer<typeof kickPayloadSchema>;

/** Script / library contents are validated in depth by the resolver. */
export const loadScriptPayloadSchema = z.object({ script: z.unknown() });
export const loadEditionPayloadSchema = z.object({ editionId: z.string().min(1).max(100) });
export const roomLibraryPayloadSchema = z.object({ library: z.unknown().nullable() });
export const reorderSeatsPayloadSchema = z.object({
  seatIds: z.array(z.string().min(1)).max(200),
});
export const assignRolePayloadSchema = z.object({
  seatId: z.string().min(1),
  roleId: z.string().min(1).max(100).nullable(),
});
export const setTokensPayloadSchema = z.object({
  roleIds: z.array(z.string().min(1).max(100)).max(50),
});
export const exportScriptPayloadSchema = z.object({
  mode: z.enum(['original', 'full']).optional(),
  strict: z.boolean().optional(),
});

const seatIdSchema = z.string().min(1).max(100);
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

// Game flow
const idSchema = z.string().min(1).max(100);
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

// Chat
export const sendChatPayloadSchema = z.object({
  text: z.string().trim().min(1).max(CHAT_TEXT_MAX_LENGTH),
  /** Whisper to this participant; omitted for the public town chat. */
  recipientId: idSchema.optional(),
});
export type SendChatPayload = z.infer<typeof sendChatPayloadSchema>;

export type SetGhostVotePayload = z.infer<typeof setGhostVotePayloadSchema>;
export type EndGamePayload = z.infer<typeof endGamePayloadSchema>;
export type SendInfoPayload = z.infer<typeof sendInfoPayloadSchema>;
export type NominatePayload = z.infer<typeof nominatePayloadSchema>;
export type StartVotePayload = z.infer<typeof startVotePayloadSchema>;
export type SetMultiplierPayload = z.infer<typeof setMultiplierPayloadSchema>;
export type SetHandPayload = z.infer<typeof setHandPayloadSchema>;

export type SetAlivePayload = z.infer<typeof setAlivePayloadSchema>;
export type SetStatusPayload = z.infer<typeof setStatusPayloadSchema>;
export type SetAlignmentPayload = z.infer<typeof setAlignmentPayloadSchema>;
export type AddReminderPayload = z.infer<typeof addReminderPayloadSchema>;
export type RemoveReminderPayload = z.infer<typeof removeReminderPayloadSchema>;

export type LoadScriptPayload = z.infer<typeof loadScriptPayloadSchema>;
export type LoadEditionPayload = z.infer<typeof loadEditionPayloadSchema>;
export type RoomLibraryPayload = z.infer<typeof roomLibraryPayloadSchema>;
export type ReorderSeatsPayload = z.infer<typeof reorderSeatsPayloadSchema>;
export type AssignRolePayload = z.infer<typeof assignRolePayloadSchema>;
export type SetTokensPayload = z.infer<typeof setTokensPayloadSchema>;
export type ExportScriptPayload = z.infer<typeof exportScriptPayloadSchema>;

export type AckResponse<T = undefined> =
  | ({ ok: true } & (T extends undefined ? { data?: undefined } : { data: T }))
  | { ok: false; error: ErrorBody };
export type Ack<T = undefined> = (response: AckResponse<T>) => void;

export type SessionEndReason = 'kicked' | 'left' | 'room_closed';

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
  /** Randomly assign characters to all non-traveller seats using the setup table. */
  'setup:randomize': (ack: Ack) => void;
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

  // Chat — everyone.
  /** Post to the town chat, or whisper to one participant (the storyteller can read it). */
  'chat:send': (payload: SendChatPayload, ack: Ack) => void;
}

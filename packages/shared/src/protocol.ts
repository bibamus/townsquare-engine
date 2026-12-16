import { z } from 'zod';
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
}

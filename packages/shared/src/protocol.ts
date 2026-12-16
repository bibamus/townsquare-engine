import { z } from 'zod';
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
}

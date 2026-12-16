import { z } from 'zod';
import type { ErrorBody, RoomState } from './rooms.js';

export const kickPayloadSchema = z.object({ playerId: z.string().min(1) });
export type KickPayload = z.infer<typeof kickPayloadSchema>;

export type AckResponse = { ok: true } | { ok: false; error: ErrorBody };
export type Ack = (response: AckResponse) => void;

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
}

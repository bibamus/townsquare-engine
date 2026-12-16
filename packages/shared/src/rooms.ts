import { z } from 'zod';

/** Unambiguous characters only (no 0/O, 1/I). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const PLAYER_NAME_MAX_LENGTH = 24;

export const playerNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(PLAYER_NAME_MAX_LENGTH, `Name must be at most ${PLAYER_NAME_MAX_LENGTH} characters`);

export const roomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`),
    `Room code must be ${ROOM_CODE_LENGTH} characters`,
  );

export const createRoomRequestSchema = z.object({ name: playerNameSchema });
export const joinRoomRequestSchema = z.object({ name: playerNameSchema });

export type CreateRoomRequest = z.input<typeof createRoomRequestSchema>;
export type JoinRoomRequest = z.input<typeof joinRoomRequestSchema>;

/** Returned when creating or joining a room; the token authenticates the WebSocket. */
export interface SessionInfo {
  roomCode: string;
  playerId: string;
  sessionToken: string;
}

export interface RoomSummary {
  code: string;
  playerCount: number;
  maxPlayers: number;
}

export type ParticipantRole = 'storyteller' | 'player';

export interface Participant {
  id: string;
  name: string;
  role: ParticipantRole;
  connected: boolean;
}

export interface RoomState {
  code: string;
  storytellerId: string;
  maxPlayers: number;
  /** In join order; the storyteller is always first. */
  participants: Participant[];
}

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'NAME_TAKEN'
  | 'INVALID_SESSION'
  | 'FORBIDDEN'
  | 'PLAYER_NOT_FOUND'
  | 'NOT_FOUND'
  | 'INTERNAL_ERROR';

export interface ErrorBody {
  code: ErrorCode;
  message: string;
}

export interface ApiErrorResponse {
  error: ErrorBody;
}

import { z } from 'zod';
import type { GameView } from './game.js';
import type { ReminderToken, SeatNote } from './grimoire.js';
import type { VoiceView } from './voice.js';
import type {
  Alignment,
  LibraryJinx,
  LibraryTier,
  NightOrder,
  NightOrderSpecial,
  ResolvedRole,
  ResolvedScript,
  Role,
  ScriptJinx,
  TeamDistribution,
} from './script/index.js';

/** Unambiguous characters only (no 0/O, 1/I). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const PLAYER_NAME_MAX_LENGTH = 24;

export const playerNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(PLAYER_NAME_MAX_LENGTH, `Name must be at most ${PLAYER_NAME_MAX_LENGTH} characters`)
  .regex(/^[^\p{Cc}]*$/u, 'Name must not contain control characters');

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
  setup: SetupView;
  game: GameView;
  voice: VoiceView;
}

/** Public part of a loaded script (the character sheet is visible to everyone). */
export interface ScriptView {
  meta: ResolvedScript['meta'];
  roles: ResolvedRole[];
  jinxes: ScriptJinx[];
  nightOrder: NightOrder;
}

export interface SeatView {
  id: string;
  playerId: string;
  /**
   * Only present for the viewer's own seat, for travellers, or for every seat when viewed
   * by the storyteller (and for everyone once the game has ended).
   */
  roleId?: string;
  /**
   * At the end-of-game reveal: the character shown instead of `roleId` because a
   * `reveal`/`replace-character` reminder sits on this seat (e.g. "Is the Clone").
   */
  revealedRoleId?: string;
  alive: boolean;
  /** Dead players have one ghost vote; `true` once it is spent. */
  ghostVoteUsed: boolean;
  /**
   * Alignment set by the storyteller (e.g. an evil townsfolk or a traveller's alignment).
   * Absent means the team's default. Only visible to the storyteller and the seat owner.
   */
  alignment?: Alignment;
  /** Storyteller sees all reminder tokens, everyone else only public ones. */
  reminders: ReminderToken[];
  /** Storyteller only. */
  drunk?: boolean;
  /** Storyteller only. */
  poisoned?: boolean;
  /** Storyteller only: killed tonight; everyone sees the death when the day begins. */
  diesAtDawn?: boolean;
  /** The viewer's own notes about this seat (players only; nobody else sees them). */
  note?: SeatNote;
}

export interface LibraryInfo {
  id: string;
  name: string;
  version?: string;
  source: LibraryTier;
  /** File name or URL the library was loaded from. */
  origin?: string;
  roleCount: number;
  warnings: string[];
}

export interface StorytellerSetupView {
  scriptWarnings: string[];
  /** E.g. distribution mismatch, disallowed duplicates, unassigned seats. */
  assignmentWarnings: string[];
  roomLibrary: LibraryInfo | null;
  /** Characters chosen for the bag (IDs, may repeat); dealt out randomly to the players. */
  bag: string[];
}

export interface SetupView {
  script: ScriptView | null;
  /** Seating order around the town square. */
  seats: SeatView[];
  /** Fabled / loric characters in play (public grimoire tokens). */
  tokens: ResolvedRole[];
  /** Expected bag distribution for the current number of non-traveller seats. */
  distribution: TeamDistribution | null;
  /** Only sent to the storyteller. */
  storyteller?: StorytellerSetupView;
}

export interface CatalogRoleView extends Role {
  source: LibraryTier;
  libraryId: string;
}

/** Response of `GET /api/roles`. */
export interface RoleCatalogResponse {
  libraries: LibraryInfo[];
  roles: CatalogRoleView[];
  editions: { id: string; name: string; libraryId: string; roles: string[] }[];
  nightOrderSpecials: NightOrderSpecial[];
  jinxes: LibraryJinx[];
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
  | 'INVALID_SCRIPT'
  | 'INVALID_LIBRARY'
  | 'ROLE_NOT_FOUND'
  | 'SEAT_NOT_FOUND'
  | 'SETUP_FAILED'
  | 'INVALID_PHASE'
  | 'NOT_ALLOWED'
  | 'VOICE_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'SERVER_FULL'
  | 'INTERNAL_ERROR';

export interface ErrorBody {
  code: ErrorCode;
  message: string;
}

export interface ApiErrorResponse {
  error: ErrorBody;
}

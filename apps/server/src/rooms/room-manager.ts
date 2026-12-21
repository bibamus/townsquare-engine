import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  RoleCatalog,
  type ChatMessage,
  type ParticipantRole,
  type RoomState,
  type RoomSummary,
  type SendChatPayload,
  type SessionInfo,
  type SetupTable,
} from '@townsquare/shared';
import { ChatLog } from '../chat/chat-log.js';
import { AppError } from '../errors.js';
import { GameFlow, type Actor, type Scheduler } from '../game/game-flow.js';
import { GameSetup, type RandomInt } from '../game/game-setup.js';
import { VoiceChannels } from '../voice/voice-channels.js';

interface PlayerRecord {
  id: string;
  name: string;
  role: ParticipantRole;
  sessionToken: string;
  /** Number of open sockets (a player may have several tabs). */
  connections: number;
}

interface RoomRecord {
  code: string;
  storytellerId: string;
  createdAt: number;
  /** When the last participant disconnected; `undefined` while someone is connected. */
  emptySince: number | undefined;
  /** Insertion order is join order. */
  players: Map<string, PlayerRecord>;
  setup: GameSetup;
  game: GameFlow;
  chat: ChatLog;
  voice: VoiceChannels;
}

export interface ChatDelivery {
  message: ChatMessage;
  /** `room` for the town chat, otherwise the players who may read the whisper. */
  audience: 'room' | string[];
}

export interface SessionRef {
  roomCode: string;
  playerId: string;
}

export interface LeaveResult {
  roomClosed: boolean;
  /** Players whose sessions ended (excluding the leaving player). */
  affectedPlayerIds: string[];
}

export interface ExpiredRoom {
  code: string;
  /** Everyone whose session ended, including the storyteller. */
  playerIds: string[];
}

export interface RoomManagerOptions {
  /** Maximum number of players per room, excluding the storyteller. */
  maxPlayers: number;
  /** Current role catalog (operator + bundled libraries). Defaults to an empty catalog. */
  catalog?: () => RoleCatalog;
  setupTable?: SetupTable;
  randomInt?: RandomInt;
  /** Timer for the voting clock hand (injectable for tests). */
  scheduler?: Scheduler;
  /** Whether the voice media server is running. */
  voiceAvailable?: () => boolean;
  /** Camera video is enabled on this server (and the media server is running). */
  videoAvailable?: () => boolean;
  /** Close rooms nobody has been connected to for this long (see {@link RoomManager.expireRooms}). */
  idleTimeoutMs?: number;
  /** Close rooms this long after they were created, even if someone is still connected. */
  maxAgeMs?: number;
  /** Maximum number of open rooms on this server. */
  maxRooms?: number;
  now?: () => number;
}

const EMPTY_CATALOG = new RoleCatalog([]);

/** In-memory store of rooms, players and session tokens. */
export class RoomManager {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly sessions = new Map<string, SessionRef>();
  private changeListener: ((roomCode: string) => void) | undefined;
  private expiryListener: ((room: ExpiredRoom) => void) | undefined;
  private readonly now: () => number;

  constructor(private readonly options: RoomManagerOptions) {
    this.now = options.now ?? Date.now;
  }

  get roomCount(): number {
    return this.rooms.size;
  }

  createRoom(storytellerName: string): SessionInfo {
    if (this.options.maxRooms !== undefined && this.rooms.size >= this.options.maxRooms) {
      throw new AppError('SERVER_FULL', 'This server has too many open rooms, try again later');
    }
    const code = this.generateRoomCode();
    const storyteller = this.createPlayer(storytellerName, 'storyteller');
    const setup = new GameSetup({
      catalog: this.options.catalog ?? (() => EMPTY_CATALOG),
      setupTable: this.options.setupTable ?? { rows: [] },
      randomInt: this.options.randomInt,
    });
    const voice = new VoiceChannels(storyteller.id);
    const createdAt = this.now();
    this.rooms.set(code, {
      code,
      storytellerId: storyteller.id,
      createdAt,
      emptySince: createdAt,
      players: new Map([[storyteller.id, storyteller]]),
      setup,
      game: new GameFlow({
        setup,
        scheduler: this.options.scheduler,
        onChange: () => this.changeListener?.(code),
        onPhaseChange: (phase) => voice.setPhase(phase),
      }),
      chat: new ChatLog(),
      voice,
    });
    return this.registerSession(code, storyteller);
  }

  /** Called when a room changes on its own (e.g. the voting clock hand moves). */
  onRoomChange(listener: (roomCode: string) => void): void {
    this.changeListener = listener;
  }

  /** Called for every room closed by {@link expireRooms}. */
  onRoomExpired(listener: (room: ExpiredRoom) => void): void {
    this.expiryListener = listener;
  }

  /**
   * Closes rooms that nobody has been connected to for `idleTimeoutMs`, and rooms older than
   * `maxAgeMs`. Called periodically by the server.
   */
  expireRooms(): ExpiredRoom[] {
    const now = this.now();
    const { idleTimeoutMs, maxAgeMs } = this.options;
    const expired: ExpiredRoom[] = [];
    for (const room of [...this.rooms.values()]) {
      const idle =
        idleTimeoutMs !== undefined &&
        room.emptySince !== undefined &&
        now - room.emptySince >= idleTimeoutMs;
      const tooOld = maxAgeMs !== undefined && now - room.createdAt >= maxAgeMs;
      if (!idle && !tooOld) continue;
      const result = { code: room.code, playerIds: [...room.players.keys()] };
      this.closeRoom(room.code);
      expired.push(result);
      this.expiryListener?.(result);
    }
    return expired;
  }

  joinRoom(roomCode: string, name: string): SessionInfo {
    const room = this.requireRoom(roomCode);
    if (this.countPlayers(room) >= this.options.maxPlayers) {
      throw new AppError('ROOM_FULL', 'This room is full');
    }
    const normalized = normalizeName(name);
    for (const player of room.players.values()) {
      if (normalizeName(player.name) === normalized) {
        throw new AppError('NAME_TAKEN', 'This name is already taken in this room');
      }
    }
    const player = this.createPlayer(name, 'player');
    room.players.set(player.id, player);
    room.setup.addSeat(player.id);
    room.voice.addParticipant(player.id);
    return this.registerSession(room.code, player);
  }

  getSummary(roomCode: string): RoomSummary {
    const room = this.requireRoom(roomCode);
    return {
      code: room.code,
      playerCount: this.countPlayers(room),
      maxPlayers: this.options.maxPlayers,
    };
  }

  /** Room state as seen by `viewerId` (hidden information is filtered per viewer). */
  getState(roomCode: string, viewerId: string): RoomState {
    const room = this.requireRoom(roomCode);
    const isStoryteller = viewerId === room.storytellerId;
    return {
      code: room.code,
      storytellerId: room.storytellerId,
      maxPlayers: this.options.maxPlayers,
      participants: [...room.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        role: p.role,
        connected: p.connections > 0,
      })),
      setup: room.setup.view(viewerId, isStoryteller, {
        reveal: room.game.currentPhase === 'ended',
      }),
      game: room.game.view(viewerId, isStoryteller),
      voice: room.voice.view(
        viewerId,
        isStoryteller,
        this.options.voiceAvailable?.() ?? false,
        this.options.videoAvailable?.() ?? false,
      ),
    };
  }

  /** IDs of everyone in the room, for per-viewer broadcasts. */
  getPlayerIds(roomCode: string): string[] {
    return [...this.requireRoom(roomCode).players.keys()];
  }

  /** The room's game setup; only the storyteller may change it. */
  setupFor(roomCode: string, actorId: string): GameSetup {
    return this.requireStoryteller(roomCode, actorId).setup;
  }

  /** Like {@link setupFor}, but only before the game has started. */
  preGameSetupFor(roomCode: string, actorId: string): GameSetup {
    const room = this.requireStoryteller(roomCode, actorId);
    room.game.requireSetupPhase();
    return room.setup;
  }

  /** The room's game setup, for a player's own notes (the storyteller has the grimoire). */
  notesFor(roomCode: string, actorId: string): GameSetup {
    const room = this.requireRoom(roomCode);
    this.requirePlayer(roomCode, actorId);
    if (room.storytellerId === actorId) {
      throw new AppError('FORBIDDEN', 'The storyteller keeps notes in the grimoire');
    }
    return room.setup;
  }

  /** The room's game flow, for storyteller-only actions. */
  gameFor(roomCode: string, actorId: string): GameFlow {
    return this.requireStoryteller(roomCode, actorId).game;
  }

  /** The room's game flow and the acting participant, for actions open to players. */
  gameAs(roomCode: string, actorId: string): { game: GameFlow; actor: Actor } {
    const room = this.requireRoom(roomCode);
    this.requirePlayer(roomCode, actorId);
    return {
      game: room.game,
      actor: { playerId: actorId, isStoryteller: room.storytellerId === actorId },
    };
  }

  /** The room's voice channels and whether the actor is the storyteller. */
  voiceAs(roomCode: string, actorId: string): { voice: VoiceChannels; isStoryteller: boolean } {
    const room = this.requireRoom(roomCode);
    this.requirePlayer(roomCode, actorId);
    return { voice: room.voice, isStoryteller: room.storytellerId === actorId };
  }

  /** The room's voice channels, for storyteller-only actions. */
  voiceFor(roomCode: string, actorId: string): VoiceChannels {
    return this.requireStoryteller(roomCode, actorId).voice;
  }

  /** Voice channels of a room, or `undefined` once it is closed. */
  findVoice(roomCode: string): VoiceChannels | undefined {
    return this.rooms.get(roomCode)?.voice;
  }

  /** Codes of all open rooms. */
  roomCodes(): string[] {
    return [...this.rooms.keys()];
  }

  /** Posts to the town chat or whispers to one other participant. */
  sendChat(roomCode: string, senderId: string, payload: SendChatPayload): ChatDelivery {
    const room = this.requireRoom(roomCode);
    const sender = this.requirePlayer(roomCode, senderId);
    const text = payload.text.trim();
    if (!text) throw new AppError('VALIDATION_ERROR', 'Message is empty');
    const context = { text, phase: room.game.currentPhase, round: room.game.currentRound };
    if (payload.recipientId === undefined) {
      const message = room.chat.post({
        channel: 'public',
        senderId,
        senderName: sender.name,
        ...context,
      });
      return { message, audience: 'room' };
    }
    if (payload.recipientId === senderId) {
      throw new AppError('NOT_ALLOWED', 'You cannot whisper to yourself');
    }
    const recipient = room.players.get(payload.recipientId);
    if (!recipient) throw new AppError('PLAYER_NOT_FOUND', 'Player not found');
    const message = room.chat.post({
      channel: 'whisper',
      senderId,
      senderName: sender.name,
      recipientId: recipient.id,
      recipientName: recipient.name,
      ...context,
    });
    return {
      message,
      audience: [...new Set([senderId, recipient.id, room.storytellerId])],
    };
  }

  /** Chat messages `viewerId` may read, oldest first. */
  chatHistory(roomCode: string, viewerId: string): ChatMessage[] {
    const room = this.requireRoom(roomCode);
    return room.chat.visibleTo(viewerId, viewerId === room.storytellerId);
  }

  private requireStoryteller(roomCode: string, actorId: string): RoomRecord {
    const room = this.requireRoom(roomCode);
    if (room.storytellerId !== actorId) {
      throw new AppError('FORBIDDEN', 'Only the storyteller can do this');
    }
    return room;
  }

  resolveSession(sessionToken: string): SessionRef | undefined {
    return this.sessions.get(sessionToken);
  }

  connect(roomCode: string, playerId: string): void {
    this.requirePlayer(roomCode, playerId).connections += 1;
    this.requireRoom(roomCode).emptySince = undefined;
  }

  /** Returns false if the player no longer exists (e.g. was kicked). */
  disconnect(roomCode: string, playerId: string): boolean {
    const room = this.rooms.get(roomCode);
    const player = room?.players.get(playerId);
    if (!room || !player) return false;
    player.connections = Math.max(0, player.connections - 1);
    this.updateEmptySince(room);
    return true;
  }

  leave(roomCode: string, playerId: string): LeaveResult {
    const room = this.requireRoom(roomCode);
    this.requirePlayer(roomCode, playerId);
    if (room.storytellerId === playerId) {
      const affectedPlayerIds = [...room.players.keys()].filter((id) => id !== playerId);
      this.closeRoom(roomCode);
      return { roomClosed: true, affectedPlayerIds };
    }
    this.removePlayer(room, playerId);
    return { roomClosed: false, affectedPlayerIds: [] };
  }

  kick(roomCode: string, actorId: string, targetId: string): void {
    const room = this.requireRoom(roomCode);
    if (room.storytellerId !== actorId) {
      throw new AppError('FORBIDDEN', 'Only the storyteller can remove players');
    }
    if (targetId === actorId) {
      throw new AppError('FORBIDDEN', 'The storyteller cannot remove themselves');
    }
    this.requirePlayer(roomCode, targetId);
    this.removePlayer(room, targetId);
  }

  closeRoom(roomCode: string): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    for (const player of room.players.values()) {
      this.sessions.delete(player.sessionToken);
    }
    room.game.dispose();
    this.rooms.delete(roomCode);
  }

  private removePlayer(room: RoomRecord, playerId: string): void {
    const player = room.players.get(playerId);
    if (!player) return;
    this.sessions.delete(player.sessionToken);
    room.players.delete(playerId);
    room.setup.removeSeat(playerId);
    room.game.removeParticipant(playerId);
    room.voice.removeParticipant(playerId);
    this.updateEmptySince(room);
  }

  private updateEmptySince(room: RoomRecord): void {
    const connected = [...room.players.values()].some((p) => p.connections > 0);
    if (connected) room.emptySince = undefined;
    else room.emptySince ??= this.now();
  }

  private registerSession(roomCode: string, player: PlayerRecord): SessionInfo {
    this.sessions.set(player.sessionToken, { roomCode, playerId: player.id });
    return { roomCode, playerId: player.id, sessionToken: player.sessionToken };
  }

  private createPlayer(name: string, role: ParticipantRole): PlayerRecord {
    return {
      id: randomUUID(),
      name,
      role,
      sessionToken: randomBytes(32).toString('base64url'),
      connections: 0,
    };
  }

  private countPlayers(room: RoomRecord): number {
    return room.players.size - 1;
  }

  private requireRoom(roomCode: string): RoomRecord {
    const room = this.rooms.get(roomCode);
    if (!room) throw new AppError('ROOM_NOT_FOUND', 'Room not found');
    return room;
  }

  private requirePlayer(roomCode: string, playerId: string): PlayerRecord {
    const player = this.requireRoom(roomCode).players.get(playerId);
    if (!player) throw new AppError('PLAYER_NOT_FOUND', 'Player not found');
    return player;
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    throw new AppError('INTERNAL_ERROR', 'Could not allocate a room code');
  }
}

function normalizeName(name: string): string {
  return name.trim().toLocaleLowerCase();
}

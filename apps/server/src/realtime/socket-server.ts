import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import {
  INVALID_SESSION_ERROR,
  addReminderPayloadSchema,
  assignRolePayloadSchema,
  endGamePayloadSchema,
  executePayloadSchema,
  exportScriptPayloadSchema,
  kickPayloadSchema,
  loadEditionPayloadSchema,
  loadScriptPayloadSchema,
  nominatePayloadSchema,
  nominationIdPayloadSchema,
  removeReminderPayloadSchema,
  reorderSeatsPayloadSchema,
  roomLibraryPayloadSchema,
  sendChatPayloadSchema,
  sendInfoPayloadSchema,
  setAlignmentPayloadSchema,
  setAlivePayloadSchema,
  setBagPayloadSchema,
  setGhostVotePayloadSchema,
  setHandPayloadSchema,
  setPendingDeathPayloadSchema,
  setSpeakHandPayloadSchema,
  setMultiplierPayloadSchema,
  setNoteRolePayloadSchema,
  setStatusPayloadSchema,
  setTokensPayloadSchema,
  startVotePayloadSchema,
  type Ack,
  type AckResponse,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type SessionEndReason,
} from '@townsquare/shared';
import { AppError } from '../errors.js';
import type { Actor, GameFlow } from '../game/game-flow.js';
import type { GameSetup } from '../game/game-setup.js';
import type { RoomManager, SessionRef } from '../rooms/room-manager.js';
import { parsePayload, playerChannel, roomChannel } from './util.js';
import { socketRateLimiter, type SocketRateLimits } from './rate-limit.js';
import {
  bindVoiceEvents,
  leaveVoiceOnDisconnect,
  registerVoiceHandlers,
  type VoiceServices,
} from './voice-handlers.js';

type SocketData = SessionRef;
export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, never, SocketData>;
export type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, never, SocketData>;

/** Scripts and role libraries can be large; Socket.IO's default is 1 MB. */
export const MAX_MESSAGE_BYTES = 5 * 1024 * 1024;

export interface Logger {
  error(obj: unknown, msg?: string): void;
}

export interface SocketServerOptions {
  /** Only accept browser connections from this origin (e.g. `https://town.example.com`). */
  allowedOrigin?: string;
  /** Per-socket event limits; unlimited when undefined. */
  rateLimits?: SocketRateLimits;
}

export function attachSocketServer(
  httpServer: HttpServer,
  rooms: RoomManager,
  log?: Logger,
  voice?: VoiceServices,
  options: SocketServerOptions = {},
): GameServer {
  const { allowedOrigin, rateLimits } = options;
  const io: GameServer = new Server(httpServer, {
    serveClient: false,
    maxHttpBufferSize: MAX_MESSAGE_BYTES,
    // Clients without an Origin header (non-browsers) still need a valid session token.
    allowRequest: allowedOrigin
      ? (req, callback) => {
          const origin = req.headers.origin;
          callback(null, origin === undefined || origin === allowedOrigin);
        }
      : undefined,
  });

  /** Like {@link handle}, but the action returns data for the ack. */
  const respond = <T>(
    ack: Ack<T> | undefined,
    action: () => { data: T; afterAck?: (() => void) | void },
  ): void => {
    let response: AckResponse<T>;
    let afterAck: (() => void) | void = undefined;
    try {
      const result = action();
      afterAck = result.afterAck;
      response = (
        result.data === undefined ? { ok: true } : { ok: true, data: result.data }
      ) as AckResponse<T>;
    } catch (err) {
      if (err instanceof AppError) {
        response = { ok: false, error: err.toBody() };
      } else {
        log?.error(err, 'Unhandled error in socket handler');
        response = { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' } };
      }
    }
    if (typeof ack === 'function') ack(response);
    afterAck?.();
  };

  /**
   * Runs an action and reports success/failure through the (untrusted) ack callback.
   * The action may return a follow-up that runs after the ack was sent (e.g. disconnecting
   * the caller, which would otherwise drop the ack).
   */
  const handle = (ack: Ack | undefined, action: () => (() => void) | void): void => {
    respond(ack as Ack<unknown> | undefined, () => {
      const afterAck = action();
      return { data: undefined, afterAck };
    });
  };
  /** Each participant gets their own view, so hidden information never leaves the server. */
  const broadcastState = (roomCode: string) => {
    for (const playerId of rooms.getPlayerIds(roomCode)) {
      io.to(playerChannel(playerId)).emit('room:state', rooms.getState(roomCode, playerId));
    }
    // Channel or membership changes may change who hears whom.
    void voice?.media.sync(roomCode).catch((err: unknown) => log?.error(err, 'Voice sync failed'));
  };
  rooms.onRoomChange(broadcastState);
  if (voice) bindVoiceEvents(io, rooms, voice.media, broadcastState);

  const endSessions = (playerIds: string[], reason: SessionEndReason) => {
    for (const playerId of playerIds) {
      const channel = playerChannel(playerId);
      io.to(channel).emit('session:ended', { reason });
      io.in(channel).disconnectSockets(true);
    }
  };
  rooms.onRoomExpired(({ code, playerIds }) => {
    endSessions(playerIds, 'expired');
    void voice?.media.closeRoom(code);
  });

  io.use((socket, next) => {
    const token: unknown = socket.handshake.auth?.sessionToken;
    const session = typeof token === 'string' ? rooms.resolveSession(token) : undefined;
    if (!session) return next(new Error(INVALID_SESSION_ERROR));
    socket.data = session;
    next();
  });

  io.on('connection', (socket: GameSocket) => {
    const { roomCode, playerId } = socket.data;
    if (rateLimits) socket.use(socketRateLimiter(rateLimits));
    // One connection per participant: a new tab takes over from the old one.
    endSessions([playerId], 'replaced');
    rooms.connect(roomCode, playerId);
    void socket.join([roomChannel(roomCode), playerChannel(playerId)]);
    socket.emit('chat:history', rooms.chatHistory(roomCode, playerId));
    broadcastState(roomCode);

    socket.on('room:leave', (ack) => {
      handle(ack, () => {
        const result = rooms.leave(roomCode, playerId);
        return () => {
          endSessions([playerId], 'left');
          if (result.roomClosed) {
            endSessions(result.affectedPlayerIds, 'room_closed');
            void voice?.media.closeRoom(roomCode);
          } else {
            broadcastState(roomCode);
          }
        };
      });
    });

    socket.on('room:kick', (payload, ack) => {
      handle(ack, () => {
        const { playerId: targetId } = parsePayload(kickPayloadSchema, payload);
        rooms.kick(roomCode, playerId, targetId);
        endSessions([targetId], 'kicked');
        broadcastState(roomCode);
      });
    });

    /** Storyteller-only setup change followed by a state broadcast. */
    const setupAction = (ack: Ack | undefined, action: (setup: GameSetup) => void) => {
      handle(ack, () => {
        action(rooms.setupFor(roomCode, playerId));
        broadcastState(roomCode);
      });
    };
    /** Like {@link setupAction}, but only before the game has started. */
    const preGameAction = (ack: Ack | undefined, action: (setup: GameSetup) => void) => {
      handle(ack, () => {
        action(rooms.preGameSetupFor(roomCode, playerId));
        broadcastState(roomCode);
      });
    };
    /** Storyteller-only game flow change. */
    const gameAction = (ack: Ack | undefined, action: (game: GameFlow) => void) => {
      handle(ack, () => {
        action(rooms.gameFor(roomCode, playerId));
        broadcastState(roomCode);
      });
    };
    /** Game action open to players; the game checks what the actor may do. */
    const playerAction = (ack: Ack | undefined, action: (game: GameFlow, actor: Actor) => void) => {
      handle(ack, () => {
        const { game, actor } = rooms.gameAs(roomCode, playerId);
        action(game, actor);
        broadcastState(roomCode);
      });
    };

    socket.on('setup:loadScript', (payload, ack) => {
      preGameAction(ack, (setup) =>
        setup.loadScript(parsePayload(loadScriptPayloadSchema, payload).script),
      );
    });
    socket.on('setup:loadEdition', (payload, ack) => {
      preGameAction(ack, (setup) =>
        setup.loadEdition(parsePayload(loadEditionPayloadSchema, payload).editionId),
      );
    });
    socket.on('setup:setRoomLibrary', (payload, ack) => {
      preGameAction(ack, (setup) =>
        setup.setRoomLibrary(parsePayload(roomLibraryPayloadSchema, payload).library ?? null),
      );
    });
    socket.on('setup:reorderSeats', (payload, ack) => {
      setupAction(ack, (setup) =>
        setup.reorderSeats(parsePayload(reorderSeatsPayloadSchema, payload).seatIds),
      );
    });
    socket.on('setup:assignRole', (payload, ack) => {
      setupAction(ack, (setup) => {
        const { seatId, roleId } = parsePayload(assignRolePayloadSchema, payload);
        setup.assignRole(seatId, roleId);
      });
    });
    socket.on('setup:randomize', (ack) => {
      preGameAction(ack, (setup) => setup.randomize());
    });
    socket.on('setup:setBag', (payload, ack) => {
      preGameAction(ack, (setup) =>
        setup.setBag(parsePayload(setBagPayloadSchema, payload).roleIds),
      );
    });
    socket.on('setup:fillBag', (ack) => {
      preGameAction(ack, (setup) => setup.fillBag());
    });
    socket.on('setup:dealBag', (ack) => {
      preGameAction(ack, (setup) => setup.dealBag());
    });
    socket.on('setup:setTokens', (payload, ack) => {
      setupAction(ack, (setup) =>
        setup.setTokens(parsePayload(setTokensPayloadSchema, payload).roleIds),
      );
    });
    socket.on('setup:exportScript', (payload, ack) => {
      respond(ack, () => {
        const options = parsePayload(exportScriptPayloadSchema, payload ?? {});
        return { data: rooms.setupFor(roomCode, playerId).exportScript(options) };
      });
    });

    socket.on('grimoire:setAlive', (payload, ack) => {
      setupAction(ack, (setup) => {
        const { seatId, alive } = parsePayload(setAlivePayloadSchema, payload);
        setup.setAlive(seatId, alive);
      });
    });
    socket.on('grimoire:setStatus', (payload, ack) => {
      setupAction(ack, (setup) => {
        const { seatId, ...status } = parsePayload(setStatusPayloadSchema, payload);
        setup.setStatus(seatId, status);
      });
    });
    socket.on('grimoire:setAlignment', (payload, ack) => {
      setupAction(ack, (setup) => {
        const { seatId, alignment } = parsePayload(setAlignmentPayloadSchema, payload);
        setup.setAlignment(seatId, alignment);
      });
    });
    socket.on('grimoire:addReminder', (payload, ack) => {
      setupAction(ack, (setup) => {
        const { seatId, roleId, text } = parsePayload(addReminderPayloadSchema, payload);
        setup.addReminder(seatId, roleId, text);
      });
    });
    socket.on('grimoire:removeReminder', (payload, ack) => {
      setupAction(ack, (setup) => {
        const { seatId, reminderId } = parsePayload(removeReminderPayloadSchema, payload);
        setup.removeReminder(seatId, reminderId);
      });
    });
    socket.on('grimoire:setGhostVote', (payload, ack) => {
      setupAction(ack, (setup) => {
        const { seatId, used } = parsePayload(setGhostVotePayloadSchema, payload);
        setup.setGhostVote(seatId, used);
      });
    });
    socket.on('grimoire:restoreGhostVotes', (ack) => {
      setupAction(ack, (setup) => setup.restoreGhostVotes());
    });

    /** A player's own notes; only they see the result, so only they get a new state. */
    const notesAction = (ack: Ack | undefined, action: (setup: GameSetup) => void) => {
      handle(ack, () => {
        action(rooms.notesFor(roomCode, playerId));
        io.to(playerChannel(playerId)).emit('room:state', rooms.getState(roomCode, playerId));
      });
    };
    socket.on('notes:setRole', (payload, ack) => {
      notesAction(ack, (setup) => {
        const { seatId, roleId } = parsePayload(setNoteRolePayloadSchema, payload);
        setup.setNoteRole(playerId, seatId, roleId);
      });
    });
    socket.on('notes:addReminder', (payload, ack) => {
      notesAction(ack, (setup) => {
        const { seatId, roleId, text } = parsePayload(addReminderPayloadSchema, payload);
        setup.addNoteReminder(playerId, seatId, roleId, text);
      });
    });
    socket.on('notes:removeReminder', (payload, ack) => {
      notesAction(ack, (setup) => {
        const { seatId, reminderId } = parsePayload(removeReminderPayloadSchema, payload);
        setup.removeNoteReminder(playerId, seatId, reminderId);
      });
    });

    socket.on('game:start', (ack) => gameAction(ack, (game) => game.start()));
    socket.on('game:advance', (ack) => gameAction(ack, (game) => game.advance()));
    socket.on('game:end', (payload, ack) => {
      gameAction(ack, (game) => game.end(parsePayload(endGamePayloadSchema, payload).winner));
    });
    socket.on('game:reset', (ack) => gameAction(ack, (game) => game.reset()));
    socket.on('info:send', (payload, ack) => {
      gameAction(ack, (game) => game.sendInfo(parsePayload(sendInfoPayloadSchema, payload)));
    });
    socket.on('info:distributeRoles', (ack) => {
      gameAction(ack, (game) => game.distributeRoles());
    });

    socket.on('nomination:create', (payload, ack) => {
      playerAction(ack, (game, actor) => {
        const { nominatorSeatId, nomineeSeatId } = parsePayload(nominatePayloadSchema, payload);
        game.nominate(actor, nominatorSeatId, nomineeSeatId);
      });
    });
    socket.on('nomination:cancel', (payload, ack) => {
      gameAction(ack, (game) =>
        game.cancelNomination(parsePayload(nominationIdPayloadSchema, payload).nominationId),
      );
    });
    socket.on('vote:start', (payload, ack) => {
      gameAction(ack, (game) => {
        const { nominationId, ...options } = parsePayload(startVotePayloadSchema, payload);
        game.startVote(nominationId, options);
      });
    });
    socket.on('vote:setMultiplier', (payload, ack) => {
      gameAction(ack, (game) => {
        const { nominationId, seatId, multiplier } = parsePayload(
          setMultiplierPayloadSchema,
          payload,
        );
        game.setMultiplier(nominationId, seatId, multiplier);
      });
    });
    socket.on('vote:setHand', (payload, ack) => {
      playerAction(ack, (game, actor) => {
        const { seatId, raised } = parsePayload(setHandPayloadSchema, payload);
        game.setHand(actor, seatId, raised);
      });
    });
    socket.on('day:execute', (payload, ack) => {
      gameAction(ack, (game) => game.execute(parsePayload(executePayloadSchema, payload).seatId));
    });
    socket.on('speak:setHand', (payload, ack) => {
      playerAction(ack, (game, actor) => {
        const { playerId: target, raised } = parsePayload(setSpeakHandPayloadSchema, payload);
        game.setSpeakHand(actor, target, raised);
      });
    });
    socket.on('grimoire:setPendingDeath', (payload, ack) => {
      gameAction(ack, (game) => {
        const { seatId, pending } = parsePayload(setPendingDeathPayloadSchema, payload);
        game.setPendingDeath(seatId, pending);
      });
    });
    socket.on('speak:clear', (ack) => {
      gameAction(ack, (game) => game.clearSpeakQueue());
    });

    // Chat messages are pushed on their own, so the history is not resent with every state.
    socket.on('chat:send', (payload, ack) => {
      handle(ack, () => {
        const { message, audience } = rooms.sendChat(
          roomCode,
          playerId,
          parsePayload(sendChatPayloadSchema, payload),
        );
        const target = audience === 'room' ? roomChannel(roomCode) : audience.map(playerChannel);
        io.to(target).emit('chat:message', message);
      });
    });

    registerVoiceHandlers({
      socket,
      rooms,
      voice,
      log,
      roomCode,
      playerId,
      handle,
      broadcastState,
    });

    socket.on('disconnect', () => {
      if (rooms.disconnect(roomCode, playerId)) broadcastState(roomCode);
      leaveVoiceOnDisconnect(rooms, voice, roomCode, playerId, socket.id, broadcastState, log);
    });
  });

  return io;
}

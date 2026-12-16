import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import {
  INVALID_SESSION_ERROR,
  addReminderPayloadSchema,
  assignRolePayloadSchema,
  exportScriptPayloadSchema,
  kickPayloadSchema,
  loadEditionPayloadSchema,
  loadScriptPayloadSchema,
  removeReminderPayloadSchema,
  reorderSeatsPayloadSchema,
  roomLibraryPayloadSchema,
  setAlignmentPayloadSchema,
  setAlivePayloadSchema,
  setStatusPayloadSchema,
  setTokensPayloadSchema,
  type Ack,
  type AckResponse,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type SessionEndReason,
} from '@townsquare/shared';
import type { z } from 'zod';
import { AppError } from '../errors.js';
import type { GameSetup } from '../game/game-setup.js';
import type { RoomManager, SessionRef } from '../rooms/room-manager.js';

type SocketData = SessionRef;
export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, never, SocketData>;
type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, never, SocketData>;

const roomChannel = (code: string) => `room:${code}`;
const playerChannel = (playerId: string) => `player:${playerId}`;

/** Scripts and role libraries can be large; Socket.IO's default is 1 MB. */
export const MAX_MESSAGE_BYTES = 5 * 1024 * 1024;

function parsePayload<T extends z.ZodType>(schema: T, payload: unknown): z.infer<T> {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Invalid payload');
  return parsed.data;
}

export interface Logger {
  error(obj: unknown, msg?: string): void;
}

export function attachSocketServer(
  httpServer: HttpServer,
  rooms: RoomManager,
  log?: Logger,
): GameServer {
  const io: GameServer = new Server(httpServer, {
    serveClient: false,
    maxHttpBufferSize: MAX_MESSAGE_BYTES,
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
  };

  const endSessions = (playerIds: string[], reason: SessionEndReason) => {
    for (const playerId of playerIds) {
      const channel = playerChannel(playerId);
      io.to(channel).emit('session:ended', { reason });
      io.in(channel).disconnectSockets(true);
    }
  };

  io.use((socket, next) => {
    const token: unknown = socket.handshake.auth?.sessionToken;
    const session = typeof token === 'string' ? rooms.resolveSession(token) : undefined;
    if (!session) return next(new Error(INVALID_SESSION_ERROR));
    socket.data = session;
    next();
  });

  io.on('connection', (socket: GameSocket) => {
    const { roomCode, playerId } = socket.data;
    rooms.connect(roomCode, playerId);
    void socket.join([roomChannel(roomCode), playerChannel(playerId)]);
    broadcastState(roomCode);

    socket.on('room:leave', (ack) => {
      handle(ack, () => {
        const result = rooms.leave(roomCode, playerId);
        return () => {
          endSessions([playerId], 'left');
          if (result.roomClosed) {
            endSessions(result.affectedPlayerIds, 'room_closed');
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

    socket.on('setup:loadScript', (payload, ack) => {
      setupAction(ack, (setup) =>
        setup.loadScript(parsePayload(loadScriptPayloadSchema, payload).script),
      );
    });
    socket.on('setup:loadEdition', (payload, ack) => {
      setupAction(ack, (setup) =>
        setup.loadEdition(parsePayload(loadEditionPayloadSchema, payload).editionId),
      );
    });
    socket.on('setup:setRoomLibrary', (payload, ack) => {
      setupAction(ack, (setup) =>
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
      setupAction(ack, (setup) => setup.randomize());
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

    socket.on('disconnect', () => {
      if (rooms.disconnect(roomCode, playerId)) broadcastState(roomCode);
    });
  });

  return io;
}

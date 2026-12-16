import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import {
  INVALID_SESSION_ERROR,
  kickPayloadSchema,
  type Ack,
  type AckResponse,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type SessionEndReason,
} from '@townsquare/shared';
import { AppError } from '../errors.js';
import type { RoomManager, SessionRef } from '../rooms/room-manager.js';

type SocketData = SessionRef;
export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, never, SocketData>;
type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, never, SocketData>;

const roomChannel = (code: string) => `room:${code}`;
const playerChannel = (playerId: string) => `player:${playerId}`;

export interface Logger {
  error(obj: unknown, msg?: string): void;
}

export function attachSocketServer(
  httpServer: HttpServer,
  rooms: RoomManager,
  log?: Logger,
): GameServer {
  const io: GameServer = new Server(httpServer, { serveClient: false });

  /**
   * Runs an action and reports success/failure through the (untrusted) ack callback.
   * The action may return a follow-up that runs after the ack was sent (e.g. disconnecting
   * the caller, which would otherwise drop the ack).
   */
  const handle = (ack: Ack | undefined, action: () => (() => void) | void): void => {
    let response: AckResponse;
    let afterAck: (() => void) | void = undefined;
    try {
      afterAck = action();
      response = { ok: true };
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

  const broadcastState = (roomCode: string) => {
    io.to(roomChannel(roomCode)).emit('room:state', rooms.getState(roomCode));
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
        const parsed = kickPayloadSchema.safeParse(payload);
        if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Invalid payload');
        rooms.kick(roomCode, playerId, parsed.data.playerId);
        endSessions([parsed.data.playerId], 'kicked');
        broadcastState(roomCode);
      });
    });

    socket.on('disconnect', () => {
      if (rooms.disconnect(roomCode, playerId)) broadcastState(roomCode);
    });
  });

  return io;
}

import type { FastifyInstance } from 'fastify';
import {
  createRoomRequestSchema,
  joinRoomRequestSchema,
  roomCodeSchema,
  type RoomSummary,
  type SessionInfo,
} from '@townsquare/shared';
import type { z } from 'zod';
import type { RateLimitConfig } from '../config.js';
import { AppError } from '../errors.js';
import type { RoomManager } from '../rooms/room-manager.js';

function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError('VALIDATION_ERROR', result.error.issues[0]?.message ?? 'Invalid request');
  }
  return result.data;
}

const perMinute = (max: number | undefined) =>
  max === undefined ? {} : { config: { rateLimit: { max, timeWindow: 60_000 } } };

export function registerRoomRoutes(
  app: FastifyInstance,
  rooms: RoomManager,
  rateLimit?: RateLimitConfig,
): void {
  const createLimit = perMinute(rateLimit?.createRoomPerMinute);
  const joinLimit = perMinute(rateLimit?.joinRoomPerMinute);

  app.post('/api/rooms', createLimit, async (request, reply): Promise<SessionInfo> => {
    const { name } = parse(createRoomRequestSchema, request.body);
    reply.code(201);
    return rooms.createRoom(name);
  });

  app.get<{ Params: { code: string } }>(
    '/api/rooms/:code',
    async (request): Promise<RoomSummary> => {
      const code = parse(roomCodeSchema, request.params.code);
      return rooms.getSummary(code);
    },
  );

  app.post<{ Params: { code: string } }>(
    '/api/rooms/:code/join',
    joinLimit,
    async (request, reply): Promise<SessionInfo> => {
      const code = parse(roomCodeSchema, request.params.code);
      const { name } = parse(joinRoomRequestSchema, request.body);
      reply.code(201);
      return rooms.joinRoom(code, name);
    },
  );
}

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { APP_NAME, type ApiErrorResponse, type HealthResponse } from '@townsquare/shared';
import type { ServerConfig } from './config.js';
import { AppError } from './errors.js';
import { registerRoomRoutes } from './http/rooms-routes.js';
import { attachSocketServer, type GameServer } from './realtime/socket-server.js';
import { RoomManager } from './rooms/room-manager.js';

declare module 'fastify' {
  interface FastifyInstance {
    rooms: RoomManager;
    io: GameServer;
  }
}

export async function buildApp(
  config: Pick<ServerConfig, 'version' | 'webDistDir' | 'maxPlayers'>,
  options: { logger?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false });

  const rooms = new RoomManager({ maxPlayers: config.maxPlayers });
  const io = attachSocketServer(app.server, rooms, app.log);
  app.decorate('rooms', rooms);
  app.decorate('io', io);
  // Disconnect sockets first, otherwise open WebSockets keep the HTTP server from closing.
  app.addHook('preClose', async () => {
    io.disconnectSockets(true);
  });

  app.setErrorHandler<Error & { statusCode?: number }>((err, request, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send({ error: err.toBody() } satisfies ApiErrorResponse);
    }
    if (err.statusCode && err.statusCode < 500) {
      return reply
        .code(err.statusCode)
        .send({ error: { code: 'VALIDATION_ERROR', message: err.message } });
    }
    request.log.error(err);
    return reply
      .code(500)
      .send({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error' } });
  });

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    name: APP_NAME,
    version: config.version,
  }));

  registerRoomRoutes(app, rooms);

  const notFound = { error: { code: 'NOT_FOUND', message: 'Not Found' } } as const;

  if (config.webDistDir) {
    const root = resolve(config.webDistDir);
    if (!existsSync(root)) {
      throw new Error(`WEB_DIST_DIR does not exist: ${root}`);
    }
    await app.register(fastifyStatic, { root, wildcard: false });
    // SPA fallback: unknown non-API routes serve index.html.
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/api/')) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send(notFound);
    });
  } else {
    app.setNotFoundHandler((_request, reply) => reply.code(404).send(notFound));
  }

  return app;
}

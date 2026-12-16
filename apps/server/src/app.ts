import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { APP_NAME, type HealthResponse } from '@townsquare/shared';
import type { ServerConfig } from './config.js';

export async function buildApp(
  config: Pick<ServerConfig, 'version' | 'webDistDir'>,
  options: { logger?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: options.logger ?? false });

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    name: APP_NAME,
    version: config.version,
  }));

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
      return reply.code(404).send({ error: 'Not Found' });
    });
  }

  return app;
}

import { lookup } from 'node:dns/promises';
import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { APP_NAME, type ApiErrorResponse, type HealthResponse } from '@townsquare/shared';
import { DEFAULT_CONFIG_DIR, type ServerConfig } from './config.js';
import { AppError } from './errors.js';
import type { Scheduler } from './game/game-flow.js';
import { registerRoleRoutes } from './http/roles-routes.js';
import { registerRoomRoutes } from './http/rooms-routes.js';
import { attachSocketServer, type GameServer } from './realtime/socket-server.js';
import { RoleRegistry, loadSetupTable } from './roles/role-registry.js';
import { RoomManager } from './rooms/room-manager.js';
import { VoiceMedia } from './voice/voice-media.js';

declare module 'fastify' {
  interface FastifyInstance {
    rooms: RoomManager;
    roles: RoleRegistry;
    io: GameServer;
    voiceMedia: VoiceMedia | undefined;
  }
}

/** REST bodies are small JSON objects; scripts and libraries are sent over the socket. */
const MAX_BODY_BYTES = 16 * 1024;
const EXPIRY_INTERVAL_MS = 60_000;

export type AppConfig = Pick<ServerConfig, 'version' | 'webDistDir' | 'maxPlayers'> &
  Partial<
    Pick<
      ServerConfig,
      | 'configDir'
      | 'roleLibraryDir'
      | 'roleLibraryUrls'
      | 'roleLibraryWatch'
      | 'voice'
      | 'publicUrl'
      | 'trustProxy'
      | 'rooms'
      | 'rateLimit'
    >
  >;

export async function buildApp(
  config: AppConfig,
  options: { logger?: boolean; fetch?: typeof fetch; scheduler?: Scheduler } = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: config.trustProxy ?? false,
    bodyLimit: MAX_BODY_BYTES,
  });

  const configDir = config.configDir ?? DEFAULT_CONFIG_DIR;
  const registry = await RoleRegistry.create({
    configDir,
    roleLibraryDir: config.roleLibraryDir,
    roleLibraryUrls: config.roleLibraryUrls,
    log: { info: (msg) => app.log.info(msg), warn: (msg) => app.log.warn(msg) },
    fetch: options.fetch,
  });
  const stopWatching = config.roleLibraryWatch ? registry.watch() : undefined;

  const rooms = new RoomManager({
    maxPlayers: config.maxPlayers,
    catalog: () => registry.catalog,
    setupTable: loadSetupTable(configDir),
    scheduler: options.scheduler,
    voiceAvailable: () => media?.available ?? false,
    videoAvailable: () => media?.videoAvailable ?? false,
    ...config.rooms,
  });
  const expiryTimer = setInterval(() => {
    for (const { code } of rooms.expireRooms()) app.log.info({ room: code }, 'Room expired');
  }, EXPIRY_INTERVAL_MS);
  expiryTimer.unref();

  let media: VoiceMedia | undefined;
  if (config.voice) {
    const voice = config.voice;
    if (!voice.announcedAddress && voice.listenIp === '0.0.0.0') {
      app.log.warn(
        'RTC_ANNOUNCED_ADDRESS is not set; voice chat only works on this machine (127.0.0.1)',
      );
    }
    try {
      const announcedAddress = voice.announcedAddress
        ? await resolveAnnouncedAddress(voice.announcedAddress, app.log)
        : voice.listenIp === '0.0.0.0'
          ? '127.0.0.1'
          : undefined;
      media = await VoiceMedia.create({
        listenIp: voice.listenIp,
        announcedAddress,
        port: voice.port,
        video: voice.video,
        access: (code) => rooms.findVoice(code),
        log: app.log,
      });
    } catch (err) {
      app.log.error(err, 'Could not start the voice media server; voice chat is disabled');
    }
  }
  const io = attachSocketServer(
    app.server,
    rooms,
    app.log,
    media && config.voice
      ? { media, turn: config.voice.turn, video: config.voice.video }
      : undefined,
    { allowedOrigin: config.publicUrl, rateLimits: config.rateLimit?.socket },
  );
  app.decorate('rooms', rooms);
  app.decorate('roles', registry);
  app.decorate('io', io);
  app.decorate('voiceMedia', media);
  app.addHook('onClose', async () => {
    clearInterval(expiryTimer);
    stopWatching?.();
    media?.close();
  });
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

  if (config.rateLimit) {
    await app.register(fastifyRateLimit, {
      max: config.rateLimit.apiPerMinute,
      timeWindow: 60_000,
      allowList: (request) => !request.url.startsWith('/api/'),
      errorResponseBuilder: (_request, context) =>
        new AppError('RATE_LIMITED', `Too many requests, retry in ${context.after}`),
    });
  }

  registerRoomRoutes(app, rooms, config.rateLimit);
  registerRoleRoutes(app, registry);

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

/**
 * Browsers ignore ICE candidates with a hostname (only mDNS `.local` names are resolved), so a
 * hostname must be announced as an IP. Prefers IPv4, which every client can reach.
 */
export async function resolveAnnouncedAddress(
  address: string,
  log: { info(msg: string): void; warn(msg: string): void },
  resolveHost: (host: string, family: 4 | 6) => Promise<string> = async (host, family) =>
    (await lookup(host, { family })).address,
): Promise<string> {
  if (isIP(address)) return address;
  for (const family of [4, 6] as const) {
    try {
      const ip = await resolveHost(address, family);
      log.info(`Announcing voice media address ${ip} (resolved from ${address})`);
      return ip;
    } catch {
      // Try the next address family.
    }
  }
  log.warn(
    `Could not resolve RTC_ANNOUNCED_ADDRESS ${address}; browsers will not reach the voice media port`,
  );
  return address;
}

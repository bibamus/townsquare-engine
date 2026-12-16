import { fileURLToPath } from 'node:url';
import type { VoiceVideoOptions } from '@townsquare/shared';
import { DEFAULT_SOCKET_RATE_LIMITS, type SocketRateLimits } from './realtime/rate-limit.js';
import type { TurnConfig } from './voice/turn.js';

/** The repository's `config/` directory (same relative location from `src/` and `dist/`). */
export const DEFAULT_CONFIG_DIR = fileURLToPath(new URL('../../../config/', import.meta.url));

export interface ServerConfig {
  host: string;
  port: number;
  version: string;
  /** Origin the app is reached at (e.g. `https://town.example.com`); browsers from other origins are rejected. */
  publicUrl: string | undefined;
  /** Fastify `trustProxy`: which reverse proxies may set `X-Forwarded-For`. */
  trustProxy: boolean | string;
  /** Directory of the built web client to serve; disabled when undefined. */
  webDistDir: string | undefined;
  /** Maximum number of players per room, excluding the storyteller. */
  maxPlayers: number;
  rooms: RoomLimits;
  /** Request limits per client IP / socket; disabled when undefined. */
  rateLimit: RateLimitConfig | undefined;
  /** Bundled configuration: `roles/` (demo libraries) and `rules/`. */
  configDir: string;
  /** Operator role libraries: every `*.json` file in this directory. */
  roleLibraryDir: string | undefined;
  /** Operator role libraries loaded over HTTP(S) at startup. */
  roleLibraryUrls: string[];
  /** Reload `roleLibraryDir` when files change. */
  roleLibraryWatch: boolean;
  /** Voice chat (mediasoup SFU); disabled when undefined. */
  voice: VoiceConfig | undefined;
}

export interface RoomLimits {
  /** Rooms nobody has been connected to for this long are closed. */
  idleTimeoutMs: number;
  /** Rooms are closed this long after they were created. */
  maxAgeMs: number;
  /** Maximum number of open rooms. */
  maxRooms: number;
}

export interface RateLimitConfig {
  /** Requests to `/api/*` per IP and minute. */
  apiPerMinute: number;
  /** Rooms created per IP and minute. */
  createRoomPerMinute: number;
  /** Room joins per IP and minute. */
  joinRoomPerMinute: number;
  socket: SocketRateLimits;
}

export interface VoiceConfig {
  /** Local address the RTC port binds to. */
  listenIp: string;
  /** Public IP or host name clients send media to; required behind NAT / in Docker. */
  announcedAddress: string | undefined;
  /** Single UDP + TCP port for all WebRTC media (`0` = random, for tests). */
  port: number;
  turn: TurnConfig;
  /** Camera video; `undefined` when `VIDEO_ENABLED=false`. */
  video: VoiceVideoOptions | undefined;
}

function parseIntInRange(name: string, raw: string | undefined, fallback: number, max: number) {
  const value = Number(raw ?? fallback);
  if (!Number.isInteger(value) || value <= 0 || value > max) {
    throw new Error(`Invalid ${name}: ${raw}`);
  }
  return value;
}

function parseUrls(raw: string | undefined): string[] {
  const urls = (raw ?? '').split(/[\s,]+/).filter(Boolean);
  for (const url of urls) {
    if (!/^https?:\/\//i.test(url)) throw new Error(`Invalid ROLE_LIBRARY_URLS entry: ${url}`);
  }
  return urls;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const publicUrl = parsePublicUrl(env.PUBLIC_URL);
  return {
    host: env.HOST ?? '0.0.0.0',
    port: parseIntInRange('PORT', env.PORT, 3000, 65535),
    version: env.APP_VERSION ?? '0.0.0',
    publicUrl,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    webDistDir: env.WEB_DIST_DIR || undefined,
    maxPlayers: parseIntInRange('MAX_PLAYERS', env.MAX_PLAYERS, 20, 100),
    rooms: {
      idleTimeoutMs:
        parseIntInRange('ROOM_IDLE_TIMEOUT', env.ROOM_IDLE_TIMEOUT, 3600, 30 * DAY) * 1000,
      maxAgeMs: parseIntInRange('ROOM_MAX_AGE', env.ROOM_MAX_AGE, DAY, 30 * DAY) * 1000,
      maxRooms: parseIntInRange('MAX_ROOMS', env.MAX_ROOMS, 500, 100_000),
    },
    rateLimit:
      env.RATE_LIMIT_ENABLED === 'false'
        ? undefined
        : {
            apiPerMinute: parseIntInRange(
              'RATE_LIMIT_API_PER_MINUTE',
              env.RATE_LIMIT_API_PER_MINUTE,
              300,
              1_000_000,
            ),
            createRoomPerMinute: parseIntInRange(
              'RATE_LIMIT_CREATE_ROOM_PER_MINUTE',
              env.RATE_LIMIT_CREATE_ROOM_PER_MINUTE,
              10,
              1_000_000,
            ),
            joinRoomPerMinute: parseIntInRange(
              'RATE_LIMIT_JOIN_ROOM_PER_MINUTE',
              env.RATE_LIMIT_JOIN_ROOM_PER_MINUTE,
              60,
              1_000_000,
            ),
            socket: DEFAULT_SOCKET_RATE_LIMITS,
          },
    configDir: env.CONFIG_DIR || DEFAULT_CONFIG_DIR,
    roleLibraryDir: env.ROLE_LIBRARY_DIR || undefined,
    roleLibraryUrls: parseUrls(env.ROLE_LIBRARY_URLS),
    roleLibraryWatch: env.ROLE_LIBRARY_WATCH === 'true',
    voice: env.VOICE_ENABLED === 'false' ? undefined : loadVoiceConfig(env, publicUrl),
  };
}

const DAY = 24 * 3600;

/** Only the origin is kept; the app must be served from the root path. */
function parsePublicUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid PUBLIC_URL: ${raw}`);
  }
  if (!/^https?:$/.test(url.protocol) || url.pathname.replace(/\/+$/, '') !== '') {
    throw new Error(`Invalid PUBLIC_URL (expected http(s)://host[:port]): ${raw}`);
  }
  return url.origin;
}

/** `true` or comma-separated addresses / CIDRs (`loopback`, `uniquelocal`, …). */
function parseTrustProxy(raw: string | undefined): boolean | string {
  const value = (raw ?? '').trim();
  if (value === '' || value === 'false') return false;
  if (value === 'true') return true;
  return value;
}

function loadVoiceConfig(env: NodeJS.ProcessEnv, publicUrl: string | undefined): VoiceConfig {
  const urls = (env.TURN_URLS ?? '').split(/[\s,]+/).filter(Boolean);
  for (const url of urls) {
    if (!/^(stun|turns?):/i.test(url)) throw new Error(`Invalid TURN_URLS entry: ${url}`);
  }
  return {
    listenIp: env.RTC_LISTEN_IP || '0.0.0.0',
    announcedAddress: env.RTC_ANNOUNCED_ADDRESS || publicHost(publicUrl),
    port: parseIntInRange('RTC_PORT', env.RTC_PORT, 40000, 65535),
    turn: {
      urls,
      secret: env.TURN_SECRET || undefined,
      ttlSeconds: parseIntInRange('TURN_TTL', env.TURN_TTL, 12 * 3600, 7 * 24 * 3600),
    },
    video:
      env.VIDEO_ENABLED === 'false'
        ? undefined
        : {
            maxBitrate:
              parseIntInRange('VIDEO_MAX_BITRATE', env.VIDEO_MAX_BITRATE, 900, 20_000) * 1000,
          },
  };
}

/** The public host is announced to WebRTC clients unless it is local-only. */
function publicHost(publicUrl: string | undefined): string | undefined {
  if (!publicUrl) return undefined;
  const host = new URL(publicUrl).hostname.replace(/^\[(.*)\]$/, '$1');
  if (host === 'localhost' || host.endsWith('.localhost')) return undefined;
  return host;
}

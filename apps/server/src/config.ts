import { fileURLToPath } from 'node:url';
import type { TurnConfig } from './voice/turn.js';

/** The repository's `config/` directory (same relative location from `src/` and `dist/`). */
export const DEFAULT_CONFIG_DIR = fileURLToPath(new URL('../../../config/', import.meta.url));

export interface ServerConfig {
  host: string;
  port: number;
  version: string;
  /** Directory of the built web client to serve; disabled when undefined. */
  webDistDir: string | undefined;
  /** Maximum number of players per room, excluding the storyteller. */
  maxPlayers: number;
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

export interface VoiceConfig {
  /** Local address the RTC port binds to. */
  listenIp: string;
  /** Public IP or host name clients send media to; required behind NAT / in Docker. */
  announcedAddress: string | undefined;
  /** Single UDP + TCP port for all WebRTC media (`0` = random, for tests). */
  port: number;
  turn: TurnConfig;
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
  return {
    host: env.HOST ?? '0.0.0.0',
    port: parseIntInRange('PORT', env.PORT, 3000, 65535),
    version: env.APP_VERSION ?? '0.0.0',
    webDistDir: env.WEB_DIST_DIR || undefined,
    maxPlayers: parseIntInRange('MAX_PLAYERS', env.MAX_PLAYERS, 20, 100),
    configDir: env.CONFIG_DIR || DEFAULT_CONFIG_DIR,
    roleLibraryDir: env.ROLE_LIBRARY_DIR || undefined,
    roleLibraryUrls: parseUrls(env.ROLE_LIBRARY_URLS),
    roleLibraryWatch: env.ROLE_LIBRARY_WATCH === 'true',
    voice: env.VOICE_ENABLED === 'false' ? undefined : loadVoiceConfig(env),
  };
}

function loadVoiceConfig(env: NodeJS.ProcessEnv): VoiceConfig {
  const urls = (env.TURN_URLS ?? '').split(/[\s,]+/).filter(Boolean);
  for (const url of urls) {
    if (!/^(stun|turns?):/i.test(url)) throw new Error(`Invalid TURN_URLS entry: ${url}`);
  }
  return {
    listenIp: env.RTC_LISTEN_IP || '0.0.0.0',
    announcedAddress: env.RTC_ANNOUNCED_ADDRESS || undefined,
    port: parseIntInRange('RTC_PORT', env.RTC_PORT, 40000, 65535),
    turn: {
      urls,
      secret: env.TURN_SECRET || undefined,
      ttlSeconds: parseIntInRange('TURN_TTL', env.TURN_TTL, 12 * 3600, 7 * 24 * 3600),
    },
  };
}

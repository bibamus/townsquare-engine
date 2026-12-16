export interface ServerConfig {
  host: string;
  port: number;
  version: string;
  /** Directory of the built web client to serve; disabled when undefined. */
  webDistDir: string | undefined;
  /** Maximum number of players per room, excluding the storyteller. */
  maxPlayers: number;
}

function parseIntInRange(name: string, raw: string | undefined, fallback: number, max: number) {
  const value = Number(raw ?? fallback);
  if (!Number.isInteger(value) || value <= 0 || value > max) {
    throw new Error(`Invalid ${name}: ${raw}`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    host: env.HOST ?? '0.0.0.0',
    port: parseIntInRange('PORT', env.PORT, 3000, 65535),
    version: env.APP_VERSION ?? '0.0.0',
    webDistDir: env.WEB_DIST_DIR || undefined,
    maxPlayers: parseIntInRange('MAX_PLAYERS', env.MAX_PLAYERS, 20, 100),
  };
}

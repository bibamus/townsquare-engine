export interface ServerConfig {
  host: string;
  port: number;
  version: string;
  /** Directory of the built web client to serve; disabled when undefined. */
  webDistDir: string | undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }
  return {
    host: env.HOST ?? '0.0.0.0',
    port,
    version: env.APP_VERSION ?? '0.0.0',
    webDistDir: env.WEB_DIST_DIR || undefined,
  };
}

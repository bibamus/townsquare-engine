import { createHmac } from 'node:crypto';
import type { VoiceIceServer } from '@townsquare/shared';

export interface TurnConfig {
  urls: string[];
  /** coturn `static-auth-secret` (`use-auth-secret`). */
  secret?: string;
  ttlSeconds: number;
}

/**
 * ICE servers for a participant. With a shared secret, short-lived credentials follow the
 * TURN REST API scheme coturn understands: `username = "<expiry>:<id>"`,
 * `credential = base64(HMAC-SHA1(secret, username))`.
 */
export function iceServersFor(
  config: TurnConfig,
  participantId: string,
  now: number = Date.now(),
): VoiceIceServer[] {
  if (config.urls.length === 0) return [];
  if (!config.secret) return [{ urls: [...config.urls] }];
  const expiry = Math.floor(now / 1000) + config.ttlSeconds;
  const username = `${expiry}:${participantId}`;
  const credential = createHmac('sha1', config.secret).update(username).digest('base64');
  return [{ urls: [...config.urls], username, credential }];
}

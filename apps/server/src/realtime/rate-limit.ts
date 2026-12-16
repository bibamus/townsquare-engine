import type { AckResponse } from '@townsquare/shared';

/** Allows bursts of `burst` events, refilled at `perSecond`. */
export interface BucketLimit {
  burst: number;
  perSecond: number;
}

export interface SocketRateLimits {
  /** All events of one socket. */
  events: BucketLimit;
  /** Additional limit for events other participants see as messages (chat, invites). */
  messages: BucketLimit;
}

export const DEFAULT_SOCKET_RATE_LIMITS: SocketRateLimits = {
  events: { burst: 60, perSecond: 20 },
  messages: { burst: 10, perSecond: 1 },
};

const MESSAGE_EVENTS = new Set(['chat:send', 'voice:invite']);

export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly limit: BucketLimit,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = limit.burst;
    this.last = now();
  }

  take(): boolean {
    const now = this.now();
    this.tokens = Math.min(
      this.limit.burst,
      this.tokens + ((now - this.last) / 1000) * this.limit.perSecond,
    );
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

const RATE_LIMITED: AckResponse = {
  ok: false,
  error: { code: 'RATE_LIMITED', message: 'Too many requests, please slow down' },
};

/**
 * Socket.IO middleware (`socket.use`) dropping events over the limit. The ack of a dropped
 * event is answered with `RATE_LIMITED`, so clients waiting for it do not hang.
 */
export function socketRateLimiter(limits: SocketRateLimits, now: () => number = Date.now) {
  const events = new TokenBucket(limits.events, now);
  const messages = new TokenBucket(limits.messages, now);
  return (packet: unknown[], next: (err?: Error) => void): void => {
    const allowed = events.take() && (!MESSAGE_EVENTS.has(String(packet[0])) || messages.take());
    if (allowed) return next();
    const ack = packet[packet.length - 1];
    if (typeof ack === 'function') (ack as (response: AckResponse) => void)(RATE_LIMITED);
  };
}

import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { iceServersFor } from './turn.js';

describe('iceServersFor', () => {
  it('returns no servers without URLs', () => {
    expect(iceServersFor({ urls: [], secret: 's', ttlSeconds: 60 }, 'p')).toEqual([]);
  });

  it('returns plain URLs without a secret (e.g. STUN)', () => {
    expect(iceServersFor({ urls: ['stun:example.org'], ttlSeconds: 60 }, 'p')).toEqual([
      { urls: ['stun:example.org'] },
    ]);
  });

  it('creates coturn REST API credentials', () => {
    const [server] = iceServersFor(
      { urls: ['turn:example.org:3478'], secret: 'secret', ttlSeconds: 3600 },
      'player-1',
      1_000_000_000_000,
    );
    expect(server?.username).toBe('1000003600:player-1');
    const expected = createHmac('sha1', 'secret').update('1000003600:player-1').digest('base64');
    expect(server?.credential).toBe(expected);
    expect(server?.urls).toEqual(['turn:example.org:3478']);
  });
});

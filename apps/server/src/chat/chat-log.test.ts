import { describe, expect, it } from 'vitest';
import { ChatLog } from './chat-log.js';

const base = { senderName: 'X', phase: 'setup', round: 0 } as const;

describe('ChatLog', () => {
  it('filters whispers per viewer', () => {
    const log = new ChatLog({ now: () => 42 });
    log.post({ ...base, channel: 'public', senderId: 'a', text: 'hi' });
    log.post({ ...base, channel: 'whisper', senderId: 'a', recipientId: 'b', text: 'psst' });

    expect(log.visibleTo('a', false).map((m) => m.text)).toEqual(['hi', 'psst']);
    expect(log.visibleTo('b', false).map((m) => m.text)).toEqual(['hi', 'psst']);
    expect(log.visibleTo('c', false).map((m) => m.text)).toEqual(['hi']);
    expect(log.visibleTo('st', true).map((m) => m.text)).toEqual(['hi', 'psst']);
    expect(log.visibleTo('a', false)[0]).toMatchObject({ sentAt: 42, id: expect.any(String) });
  });

  it('drops the oldest messages beyond the limit', () => {
    const log = new ChatLog({ maxMessages: 2 });
    for (const text of ['1', '2', '3']) {
      log.post({ ...base, channel: 'public', senderId: 'a', text });
    }
    expect(log.visibleTo('a', false).map((m) => m.text)).toEqual(['2', '3']);
  });
});

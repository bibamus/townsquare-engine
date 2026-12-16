import { describe, expect, it } from 'vitest';
import { CHAT_TEXT_MAX_LENGTH } from '@townsquare/shared';
import { Table } from './harness/table.js';
import { useServer } from './harness/use-server.js';

const ctx = useServer();
const NAMES = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin'];

describe('text chat', () => {
  it('delivers town chat to everyone, also before the game starts', async () => {
    const table = await Table.create(ctx.server, NAMES);
    const alice = table.player('Alice');
    await alice.ok('chat:send', { text: '  Hello town!  ' });
    await table.st.ok('chat:send', { text: 'Welcome' });

    for (const client of table.all) {
      await client.waitForChat((m) => m.text === 'Welcome', 'the storyteller message');
      expect(client.chat.map((m) => [m.channel, m.senderName, m.text])).toEqual([
        ['public', 'Alice', 'Hello town!'],
        ['public', 'Story', 'Welcome'],
      ]);
      expect(client.chat[0]).toMatchObject({ senderId: alice.playerId, phase: 'setup', round: 0 });
    }
  });

  it('shows whispers only to the two participants and the storyteller', async () => {
    const table = await Table.create(ctx.server, NAMES);
    await table.loadDemoScript();
    await table.assignTeams({ minion: ['Dave'], demon: ['Erin'] });
    await table.start();
    await table.advance();
    const [alice, bob, carol] = [table.player('Alice'), table.player('Bob'), table.player('Carol')];

    await alice.ok('chat:send', { text: 'I am the investigator', recipientId: bob.playerId });
    await bob.ok('chat:send', { text: 'Sure you are', recipientId: alice.playerId });
    await carol.ok('chat:send', { text: 'Psst, storyteller', recipientId: table.st.playerId });
    await table.st.ok('chat:send', { text: 'Yes?', recipientId: carol.playerId });
    await carol.ok('chat:send', { text: 'Anyone?' });

    const isLast = (m: { text: string }) => m.text === 'Anyone?';
    await Promise.all(table.all.map((c) => c.waitForChat(isLast, 'the last message')));

    const texts = (name: string) =>
      (name === 'Story' ? table.st : table.player(name)).chat.map((m) => m.text);
    expect(texts('Alice')).toEqual(['I am the investigator', 'Sure you are', 'Anyone?']);
    expect(texts('Bob')).toEqual(['I am the investigator', 'Sure you are', 'Anyone?']);
    expect(texts('Carol')).toEqual(['Psst, storyteller', 'Yes?', 'Anyone?']);
    expect(texts('Dave')).toEqual(['Anyone?']);
    expect(texts('Story')).toEqual([
      'I am the investigator',
      'Sure you are',
      'Psst, storyteller',
      'Yes?',
      'Anyone?',
    ]);
    expect(table.st.chat[0]).toMatchObject({
      channel: 'whisper',
      senderName: 'Alice',
      recipientId: bob.playerId,
      recipientName: 'Bob',
      phase: 'day',
      round: 1,
    });
  });

  it('sends each participant their visible history after a reconnect', async () => {
    const table = await Table.create(ctx.server, NAMES);
    const [alice, bob, dave] = [table.player('Alice'), table.player('Bob'), table.player('Dave')];
    await alice.ok('chat:send', { text: 'Public' });
    await alice.ok('chat:send', { text: 'Secret', recipientId: bob.playerId });
    await bob.waitForChat((m) => m.text === 'Secret');

    await bob.reconnect();
    await dave.reconnect();
    await table.st.reconnect();
    expect(bob.chat.map((m) => m.text)).toEqual(['Public', 'Secret']);
    expect(dave.chat.map((m) => m.text)).toEqual(['Public']);
    expect(table.st.chat.map((m) => m.text)).toEqual(['Public', 'Secret']);
  });

  it('keeps whispers readable after a participant left', async () => {
    const table = await Table.create(ctx.server, NAMES);
    const [alice, bob] = [table.player('Alice'), table.player('Bob')];
    await alice.ok('chat:send', { text: 'Bye', recipientId: bob.playerId });
    await alice.ok('room:leave');
    await bob.reconnect();
    expect(bob.chat).toMatchObject([{ text: 'Bye', senderName: 'Alice' }]);
    expect(await bob.fails('chat:send', { text: 'Wait', recipientId: alice.playerId })).toBe(
      'PLAYER_NOT_FOUND',
    );
  });

  it('rejects invalid messages', async () => {
    const table = await Table.create(ctx.server, NAMES);
    const alice = table.player('Alice');
    expect(await alice.fails('chat:send', { text: '   ' })).toBe('VALIDATION_ERROR');
    expect(await alice.fails('chat:send', { text: 'x'.repeat(CHAT_TEXT_MAX_LENGTH + 1) })).toBe(
      'VALIDATION_ERROR',
    );
    expect(await alice.emitRaw('chat:send', { text: 42 })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR' },
    });
    expect(await alice.fails('chat:send', { text: 'Me', recipientId: alice.playerId })).toBe(
      'NOT_ALLOWED',
    );
    expect(await alice.fails('chat:send', { text: 'Hi', recipientId: 'nobody' })).toBe(
      'PLAYER_NOT_FOUND',
    );
    await alice.ok('chat:send', { text: 'Still works' });
    await table.player('Bob').waitForChat((m) => m.text === 'Still works');
    expect(table.player('Bob').chat).toHaveLength(1);
  });
});

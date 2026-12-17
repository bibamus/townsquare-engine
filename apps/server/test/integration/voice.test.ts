import { describe, expect, it } from 'vitest';
import type { VoiceJoinResponse } from '@townsquare/shared';
import { Table } from './harness/table.js';
import { TestClient } from './harness/test-client.js';
import { useServer } from './harness/use-server.js';

const ctx = useServer({ voice: true });
const NAMES = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin'];

let nextSsrc = 1000;

/** RTP parameters as a browser would send them for an Opus microphone track. */
function fakeRtpParameters() {
  return {
    codecs: [
      {
        mimeType: 'audio/opus',
        payloadType: 111,
        clockRate: 48000,
        channels: 2,
        parameters: { useinbandfec: 1 },
        rtcpFeedback: [],
      },
    ],
    encodings: [{ ssrc: nextSsrc++ }],
    headerExtensions: [],
    rtcp: { cname: `cname-${nextSsrc}` },
  };
}

/** Joins voice, announces receive capabilities and starts sending (no real media flows). */
async function joinVoice(client: TestClient): Promise<VoiceJoinResponse> {
  const response = await client.emit('voice:join');
  if (!response.ok) throw new Error(`${client.name}: voice:join failed: ${response.error.code}`);
  const data = response.data as VoiceJoinResponse;
  await client.ok('voice:ready', {
    rtpCapabilities: data.routerRtpCapabilities as Record<string, unknown>,
  });
  const produced = await client.emit('voice:produce', { rtpParameters: fakeRtpParameters() });
  if (!produced.ok) throw new Error(`${client.name}: voice:produce failed`);
  return data;
}

async function voiceTable(names = NAMES) {
  const table = await Table.create(ctx.server, names);
  for (const client of table.all) await joinVoice(client);
  await table.everyone((s) => s.voice.joinedIds.length === names.length + 1, 'all in voice');
  return table;
}

const others = (table: Table, client: TestClient, except: TestClient[] = []) =>
  table.all
    .filter((c) => c !== client && !except.includes(c))
    .map((c) => c.playerId)
    .sort();

const ids = (...clients: TestClient[]) => clients.map((c) => c.playerId).sort();

function expectHearing(client: TestClient, speakerIds: string[]) {
  const expected = [...speakerIds].sort().join();
  return client.waitForVoice((c) => c.hearing.join() === expected, `hearing ${expected}`);
}

describe('voice chat', () => {
  it('routes everyone in the square to everyone else', async () => {
    const table = await Table.create(ctx.server, NAMES);
    expect(table.st.state.voice).toMatchObject({ available: true, joinedIds: [] });
    const alice = table.player('Alice');
    const data = await joinVoice(alice);
    expect(data.iceServers).toEqual([
      {
        urls: ['turn:127.0.0.1:3478'],
        username: expect.stringMatching(new RegExp(`^\\d+:${alice.playerId}$`)),
        credential: expect.any(String),
      },
    ]);
    expect(data.sendTransport.id).not.toBe(data.recvTransport.id);
    expect(data.video).toBeNull();
    expect(table.st.state.voice).toMatchObject({ videoAvailable: false });
    expect(
      await alice.fails('voice:produce', { kind: 'video', rtpParameters: fakeRtpParameters() }),
    ).toBe('NOT_ALLOWED');
    for (const client of table.all.filter((c) => c !== alice)) await joinVoice(client);
    await table.everyone((s) => s.voice.joinedIds.length === NAMES.length + 1, 'all joined');
    for (const client of table.all) await expectHearing(client, others(table, client));
    expect(table.st.state.voice.channels).toEqual([
      { id: 'square', kind: 'square', memberIds: table.all.map((c) => c.playerId) },
    ]);
  });

  it('keeps private calls private and dissolves them when one player is left', async () => {
    const table = await voiceTable();
    const [alice, bob, carol] = [table.player('Alice'), table.player('Bob'), table.player('Carol')];

    await alice.ok('voice:invite', { playerIds: [bob.playerId] });
    const invite = (await bob.waitFor((s) => s.voice.invites.length === 1)).voice.invites[0]!;
    expect(invite).toMatchObject({ fromId: alice.playerId, toId: bob.playerId });
    expect(carol.state.voice.invites).toEqual([]);
    await bob.ok('voice:respondInvite', { inviteId: invite.id, accept: true });

    await expectHearing(alice, ids(bob));
    await expectHearing(bob, ids(alice));
    await expectHearing(carol, others(table, carol, [alice, bob]));
    await expectHearing(table.st, others(table, table.st, [alice, bob]));
    const call = table.st.state.voice.channels.find((c) => c.kind === 'call');
    expect(call?.memberIds).toEqual([alice.playerId, bob.playerId]);

    // Bob brings Carol in; Alice leaves; Bob and Carol stay together.
    await bob.ok('voice:invite', { playerIds: [carol.playerId] });
    const second = (await carol.waitFor((s) => s.voice.invites.length === 1)).voice.invites[0]!;
    await carol.ok('voice:respondInvite', { inviteId: second.id, accept: true });
    await expectHearing(alice, ids(bob, carol));
    await alice.ok('voice:returnToSquare');
    await expectHearing(bob, ids(carol));
    await expectHearing(alice, others(table, alice, [bob, carol]));

    await carol.ok('voice:returnToSquare');
    for (const client of table.all) await expectHearing(client, others(table, client));
  });

  it('keeps the square open at night but closes private calls; the storyteller talks privately', async () => {
    const table = await voiceTable();
    const [alice, bob] = [table.player('Alice'), table.player('Bob')];
    await alice.ok('voice:invite', { playerIds: [bob.playerId] });
    const invite = (await bob.waitFor((s) => s.voice.invites.length === 1)).voice.invites[0]!;
    await bob.ok('voice:respondInvite', { inviteId: invite.id, accept: true });
    await expectHearing(alice, ids(bob));

    await table.loadDemoScript();
    await table.assignTeams({ minion: ['Dave'], demon: ['Erin'] });
    await table.start();
    expect(table.st.state.voice.channels.map((c) => c.kind)).toEqual(['square']);
    for (const client of table.all) await expectHearing(client, others(table, client));
    expect(await alice.fails('voice:invite', { playerIds: [bob.playerId] })).toBe('NOT_ALLOWED');

    await table.st.ok('voice:talk', { playerIds: [alice.playerId] });
    await expectHearing(table.st, ids(alice));
    await expectHearing(alice, ids(table.st));
    await expectHearing(bob, others(table, bob, [alice, table.st]));

    await table.advance();
    for (const client of table.all) await expectHearing(client, others(table, client));
    await alice.ok('voice:invite', { playerIds: [bob.playerId] });
  });

  it('lets the storyteller mute, move and return players', async () => {
    const table = await voiceTable();
    const [alice, bob, carol] = [table.player('Alice'), table.player('Bob'), table.player('Carol')];

    await table.st.ok('voice:setMuted', { playerId: alice.playerId, muted: true });
    for (const client of table.all.filter((c) => c !== alice)) {
      await expectHearing(client, others(table, client, [alice]));
    }
    await expectHearing(alice, others(table, alice));
    await table.st.ok('voice:muteAll', { muted: false });
    await expectHearing(bob, others(table, bob));

    await table.st.ok('voice:move', { playerId: bob.playerId, channelId: 'storyteller' });
    await table.st.ok('voice:move', { playerId: carol.playerId, channelId: 'storyteller' });
    await expectHearing(table.st, ids(bob, carol));
    await expectHearing(bob, ids(table.st, carol));
    await table.st.ok('voice:returnAll');
    for (const client of table.all) await expectHearing(client, others(table, client));

    await table.st.ok('voice:setPrivateCallsAllowed', { allowed: false });
    expect(await alice.fails('voice:invite', { playerIds: [bob.playerId] })).toBe('NOT_ALLOWED');
  });

  it('lets the storyteller join, invite and be invited to private calls', async () => {
    const table = await voiceTable();
    const [alice, bob, carol] = [table.player('Alice'), table.player('Bob'), table.player('Carol')];
    await alice.ok('voice:invite', { playerIds: [bob.playerId] });
    const invite = (await bob.waitFor((s) => s.voice.invites.length === 1)).voice.invites[0]!;
    await bob.ok('voice:respondInvite', { inviteId: invite.id, accept: true });
    const call = (await table.st.waitFor((s) => s.voice.channels.length === 2)).voice.channels[1]!;

    await table.st.ok('voice:joinCall', { channelId: call.id });
    await expectHearing(table.st, ids(alice, bob));
    await expectHearing(alice, ids(bob, table.st));
    await table.st.ok('voice:returnToSquare');
    await expectHearing(alice, ids(bob));

    // Private calls are off, but not for calls with the storyteller.
    await table.st.ok('voice:setPrivateCallsAllowed', { allowed: false });
    await carol.ok('voice:invite', { playerIds: [table.st.playerId] });
    const request = (await table.st.waitFor((s) => s.voice.invites.length === 1)).voice.invites[0]!;
    await table.st.ok('voice:respondInvite', { inviteId: request.id, accept: true });
    await expectHearing(carol, ids(table.st));
    await expectHearing(table.st, ids(carol));
  });

  it('rejects storyteller voice actions from players and media actions before joining', async () => {
    const table = await Table.create(ctx.server, NAMES);
    const [alice, bob] = [table.player('Alice'), table.player('Bob')];
    expect(await alice.fails('voice:talk', { playerIds: [bob.playerId] })).toBe('FORBIDDEN');
    expect(await alice.fails('voice:setMuted', { playerId: bob.playerId, muted: true })).toBe(
      'FORBIDDEN',
    );
    expect(await alice.fails('voice:muteAll', { muted: true })).toBe('FORBIDDEN');
    expect(await alice.fails('voice:returnAll')).toBe('FORBIDDEN');
    expect(await alice.fails('voice:setPrivateCallsAllowed', { allowed: false })).toBe('FORBIDDEN');
    expect(
      await alice.fails('voice:move', { playerId: bob.playerId, channelId: 'storyteller' }),
    ).toBe('FORBIDDEN');
    expect(await alice.fails('voice:joinCall', { channelId: 'call-1' })).toBe('FORBIDDEN');

    expect(await alice.fails('voice:produce', { rtpParameters: fakeRtpParameters() })).toBe(
      'NOT_ALLOWED',
    );
    expect(await alice.fails('voice:setPaused', { paused: true })).toBe('NOT_ALLOWED');
    expect((await alice.emitRaw('voice:ready', { rtpCapabilities: 'x' })).ok).toBe(false);

    await alice.emit('voice:join');
    expect(await alice.fails('voice:produce', { rtpParameters: { codecs: [] } })).toBe(
      'VALIDATION_ERROR',
    );
    expect(
      await alice.fails('voice:connectTransport', { transportId: 'nope', dtlsParameters: {} }),
    ).toBe('NOT_FOUND');
    await alice.ok('voice:produce', { rtpParameters: fakeRtpParameters() });
    expect(await alice.fails('voice:produce', { rtpParameters: fakeRtpParameters() })).toBe(
      'NOT_ALLOWED',
    );
    await alice.ok('voice:setPaused', { paused: true });
  });

  it('cleans up when players leave voice, disconnect, rejoin from another tab or are kicked', async () => {
    const table = await voiceTable();
    const [alice, bob, carol] = [table.player('Alice'), table.player('Bob'), table.player('Carol')];

    await alice.ok('voice:leave');
    await table.st.waitFor((s) => !s.voice.joinedIds.includes(alice.playerId), 'Alice left');
    await expectHearing(bob, others(table, bob, [alice]));

    bob.disconnect();
    await table.st.waitFor((s) => !s.voice.joinedIds.includes(bob.playerId), 'Bob gone');
    await expectHearing(carol, others(table, carol, [alice]));

    // Carol opens a second tab, which ends the first one, and joins voice there.
    const carolGone = carol.once('disconnect');
    const tab = await TestClient.connect(ctx.server.url, 'Carol (tab 2)', carol.session);
    await carolGone;
    expect(carol.endedReasons).toEqual(['replaced']);
    await joinVoice(tab);
    const [dave, erin] = [table.player('Dave'), table.player('Erin')];
    await expectHearing(table.st, ids(carol, dave, erin));

    await table.st.ok('room:kick', { playerId: carol.playerId });
    await expectHearing(table.st, ids(dave, erin));
  });
});

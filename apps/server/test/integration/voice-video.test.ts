import { describe, expect, it } from 'vitest';
import type { VoiceJoinResponse } from '@townsquare/shared';
import { Table } from './harness/table.js';
import { TestClient } from './harness/test-client.js';
import { useServer } from './harness/use-server.js';

const ctx = useServer({ voice: true, video: true });
const NAMES = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin'];

let nextSsrc = 5000;

function fakeAudio() {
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

/** RTP parameters as a browser would send them for a VP8 camera track with three layers. */
function fakeVideo() {
  const cname = `cname-${nextSsrc}`;
  return {
    codecs: [
      {
        mimeType: 'video/VP8',
        payloadType: 96,
        clockRate: 90000,
        parameters: {},
        rtcpFeedback: [{ type: 'nack' }, { type: 'nack', parameter: 'pli' }],
      },
    ],
    encodings: [0, 1, 2].map(() => ({ ssrc: nextSsrc++, scalabilityMode: 'L1T3' })),
    headerExtensions: [],
    rtcp: { cname },
  };
}

async function joinVoice(client: TestClient): Promise<VoiceJoinResponse> {
  const response = await client.emit('voice:join');
  if (!response.ok) throw new Error(`${client.name}: voice:join failed: ${response.error.code}`);
  const data = response.data as VoiceJoinResponse;
  await client.ok('voice:ready', {
    rtpCapabilities: data.routerRtpCapabilities as Record<string, unknown>,
  });
  await client.ok('voice:produce', { rtpParameters: fakeAudio() });
  return data;
}

const startCamera = (client: TestClient) =>
  client.ok('voice:produce', { kind: 'video', rtpParameters: fakeVideo() });

async function voiceTable() {
  const table = await Table.create(ctx.server, NAMES);
  for (const client of table.all) await joinVoice(client);
  await table.everyone((s) => s.voice.joinedIds.length === NAMES.length + 1, 'all in voice');
  return table;
}

const ids = (...clients: TestClient[]) => clients.map((c) => c.playerId).sort();

function expectSeeing(client: TestClient, senders: TestClient[]) {
  const expected = ids(...senders).join();
  return client.waitForVoice((c) => c.seeing.join() === expected, `seeing ${expected}`);
}

describe('voice video', () => {
  it('offers video, shows cameras to the channel and stops them', async () => {
    const table = await Table.create(ctx.server, NAMES);
    expect(table.st.state.voice).toMatchObject({
      videoAvailable: true,
      videoAllowed: true,
      cameraIds: [],
    });
    const [alice, bob] = [table.player('Alice'), table.player('Bob')];
    const data = await joinVoice(alice);
    expect(data.video).toEqual({ maxBitrate: 900_000 });
    for (const client of table.all.filter((c) => c !== alice)) await joinVoice(client);

    await startCamera(alice);
    await table.everyone((s) => s.voice.cameraIds.includes(alice.playerId), 'camera on');
    for (const client of table.all.filter((c) => c !== alice)) {
      await expectSeeing(client, [alice]);
      expect(client.hearing).toContain(alice.playerId);
    }
    await expectSeeing(alice, []);
    expect(await alice.fails('voice:produce', { kind: 'video', rtpParameters: fakeVideo() })).toBe(
      'NOT_ALLOWED',
    );

    const video = [...bob.consumers.values()].find((c) => c.kind === 'video')!;
    expect((video.rtpParameters as { codecs: { mimeType: string }[] }).codecs[0]!.mimeType).toBe(
      'video/VP8',
    );
    await bob.ok('voice:setVideoTile', { consumerId: video.id, height: 180 });
    await bob.ok('voice:setVideoTile', { consumerId: video.id, height: 0 });
    expect(await bob.fails('voice:setVideoTile', { consumerId: 'nope', height: 180 })).toBe(
      'NOT_FOUND',
    );
    expect((await bob.emitRaw('voice:setVideoTile', { consumerId: video.id, height: -1 })).ok).toBe(
      false,
    );
    await alice.ok('voice:setPaused', { kind: 'video', paused: true });

    await alice.ok('voice:stopVideo');
    await table.everyone((s) => s.voice.cameraIds.length === 0, 'camera off');
    await expectSeeing(bob, []);
    expect(bob.hearing).toContain(alice.playerId);
  });

  it('follows private calls, the night and storyteller mutes', async () => {
    const table = await voiceTable();
    const [alice, bob, carol] = [table.player('Alice'), table.player('Bob'), table.player('Carol')];
    for (const client of [alice, bob, table.st]) await startCamera(client);
    await expectSeeing(carol, [alice, bob, table.st]);

    await alice.ok('voice:invite', { playerIds: [bob.playerId] });
    const invite = (await bob.waitFor((s) => s.voice.invites.length === 1)).voice.invites[0]!;
    await bob.ok('voice:respondInvite', { inviteId: invite.id, accept: true });
    await expectSeeing(alice, [bob]);
    await expectSeeing(carol, [table.st]);

    // A storyteller mute silences the microphone only.
    await alice.ok('voice:returnToSquare');
    await table.st.ok('voice:setMuted', { playerId: alice.playerId, muted: true });
    await carol.waitForVoice((c) => !c.hearing.includes(alice.playerId), 'Alice muted');
    await expectSeeing(carol, [alice, table.st]);

    await table.loadDemoScript();
    await table.assignTeams({ minion: ['Dave'], demon: ['Erin'] });
    await table.start();
    await expectSeeing(carol, [alice, bob, table.st]);
    await table.st.ok('voice:talk', { playerIds: [alice.playerId] });
    await expectSeeing(table.st, [alice]);
    await expectSeeing(alice, [table.st]);
    await expectSeeing(carol, [bob]);
  });

  it('lets the storyteller turn video off', async () => {
    const table = await voiceTable();
    const [alice, bob] = [table.player('Alice'), table.player('Bob')];
    expect(await alice.fails('voice:setVideoAllowed', { allowed: false })).toBe('FORBIDDEN');
    await startCamera(alice);
    await expectSeeing(bob, [alice]);

    await table.st.ok('voice:setVideoAllowed', { allowed: false });
    await table.everyone((s) => !s.voice.videoAllowed && s.voice.cameraIds.length === 0, 'off');
    await expectSeeing(bob, []);
    expect(await bob.fails('voice:produce', { kind: 'video', rtpParameters: fakeVideo() })).toBe(
      'NOT_ALLOWED',
    );
    expect(bob.hearing).toContain(alice.playerId);

    await table.st.ok('voice:setVideoAllowed', { allowed: true });
    await startCamera(bob);
    await expectSeeing(alice, [bob]);
  });

  it('turns the camera off when leaving voice or switching tabs', async () => {
    const table = await voiceTable();
    const [alice, bob] = [table.player('Alice'), table.player('Bob')];
    await startCamera(alice);
    await startCamera(bob);
    await expectSeeing(table.st, [alice, bob]);

    await alice.ok('voice:leave');
    await table.st.waitFor((s) => s.voice.cameraIds.join() === bob.playerId, 'Alice left');
    await expectSeeing(table.st, [bob]);

    const bobGone = bob.once('disconnect');
    const tab = await TestClient.connect(ctx.server.url, 'Bob (tab 2)', bob.session);
    await bobGone;
    expect(bob.endedReasons).toEqual(['replaced']);
    await joinVoice(tab);
    await table.st.waitFor((s) => s.voice.cameraIds.length === 0, 'Bob camera off');
    await expectSeeing(table.st, []);
  });
});

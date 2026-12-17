import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AckResponse, VoiceConsumerInfo, VoiceJoinResponse } from '@townsquare/shared';
import type { types } from 'mediasoup-client';
import type { VoiceServerEvent, VoiceSignal } from '../useRoomConnection.js';
import { simulcastEncodings, VoiceClient, type AudioSink } from './voice-client.js';

type Handler = (...args: unknown[]) => void;

class FakeEmitter {
  handlers = new Map<string, Handler[]>();
  on(event: string, handler: Handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    for (const h of this.handlers.get(event) ?? []) h(...args);
  }
}

class FakeProducer extends FakeEmitter {
  paused = false;
  closed = false;
  track: unknown;
  constructor(track: unknown) {
    super();
    this.track = track;
  }
  pause() {
    this.paused = true;
  }
  resume() {
    this.paused = false;
  }
  close() {
    this.closed = true;
  }
  replaceTrack({ track }: { track: unknown }) {
    this.track = track;
    return Promise.resolve();
  }
}

class FakeTransport extends FakeEmitter {
  closed = false;
  producer: FakeProducer | undefined;
  producers: FakeProducer[] = [];
  produced: { encodings?: unknown }[] = [];
  consumers: { id: string; kind: string; closed: boolean; track: unknown; close: () => void }[] =
    [];
  constructor(public id: string) {
    super();
  }
  async produce(options: { track: unknown; encodings?: unknown; appData: { paused?: boolean } }) {
    const kind = options.encodings ? 'video' : 'audio';
    this.produced.push(options);
    await new Promise<string>((resolve, reject) =>
      this.emit(
        'produce',
        { kind, rtpParameters: { codecs: [] }, appData: options.appData },
        ({ id }: { id: string }) => resolve(id),
        reject,
      ),
    );
    const producer = new FakeProducer(options.track);
    this.producers.push(producer);
    if (kind === 'audio') this.producer = producer;
    return producer;
  }
  consume(options: { id: string; kind: string }) {
    const consumer = {
      id: options.id,
      kind: options.kind,
      closed: false,
      track: { id: `track-${options.id}` },
      close() {
        this.closed = true;
      },
    };
    this.consumers.push(consumer);
    return Promise.resolve(consumer);
  }
  close() {
    this.closed = true;
  }
}

const joinResponse: VoiceJoinResponse = {
  routerRtpCapabilities: { codecs: [] },
  iceServers: [{ urls: ['turn:example.org'], username: 'u', credential: 'c' }],
  sendTransport: { id: 'send', iceParameters: {}, iceCandidates: [], dtlsParameters: {} },
  recvTransport: { id: 'recv', iceParameters: {}, iceCandidates: [], dtlsParameters: {} },
  video: null,
};

function setup({ mic = true, camera = true }: { mic?: boolean; camera?: boolean } = {}) {
  const listeners = new Map<VoiceServerEvent, Set<(payload: unknown) => void>>();
  const requests: [string, unknown][] = [];
  const responses: Record<string, AckResponse<unknown>> = {
    'voice:join': { ok: true, data: joinResponse },
    'voice:produce': { ok: true, data: { id: 'producer-1' } },
  };
  const signal: VoiceSignal = {
    request: <T>(event: string, payload?: unknown) => {
      requests.push([event, payload]);
      return Promise.resolve((responses[event] ?? { ok: true }) as AckResponse<T>);
    },
    subscribe: (event, handler) => {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(handler as (payload: unknown) => void);
      return () => set.delete(handler as (payload: unknown) => void);
    },
  };
  const server = <E extends VoiceServerEvent>(event: E, payload: unknown) => {
    for (const handler of listeners.get(event) ?? []) handler(payload);
  };

  const transports: FakeTransport[] = [];
  const device = {
    load: vi.fn(() => Promise.resolve()),
    rtpCapabilities: { codecs: ['opus'] },
    createSendTransport: vi.fn(({ id }: { id: string }) => {
      const t = new FakeTransport(id);
      transports.push(t);
      return t;
    }),
    createRecvTransport: vi.fn(({ id }: { id: string }) => {
      const t = new FakeTransport(id);
      transports.push(t);
      return t;
    }),
  };
  const micTrack = { stop: vi.fn() };
  const cameraTracks: { id: string; stop: ReturnType<typeof vi.fn> }[] = [];
  const getUserMedia = vi.fn((constraints: MediaStreamConstraints) => {
    if (constraints.video) {
      if (!camera) return Promise.reject(new Error('denied'));
      const track = { id: `cam-${cameraTracks.length}`, stop: vi.fn() };
      cameraTracks.push(track);
      return Promise.resolve({ getVideoTracks: () => [track] } as unknown as MediaStream);
    }
    return mic
      ? Promise.resolve({ getAudioTracks: () => [micTrack] } as unknown as MediaStream)
      : Promise.reject(new Error('denied'));
  });
  const audios: (AudioSink & { play: ReturnType<typeof vi.fn> })[] = [];
  const client = new VoiceClient(signal, {
    createDevice: () => device as unknown as types.Device,
    getUserMedia,
    createAudio: () => {
      const audio = {
        srcObject: null,
        volume: 1,
        muted: false,
        autoplay: false,
        play: vi.fn(() => Promise.resolve()),
        pause: vi.fn(),
      };
      audios.push(audio);
      return audio;
    },
    createStream: (tracks) => ({ tracks }) as unknown as MediaProvider,
  });
  return {
    client,
    signal,
    server,
    requests,
    responses,
    device,
    transports,
    micTrack,
    cameraTracks,
    getUserMedia,
    audios,
  };
}

function withVideo(responses: Record<string, AckResponse<unknown>>) {
  responses['voice:join'] = { ok: true, data: { ...joinResponse, video: { maxBitrate: 900_000 } } };
  responses['voice:produce'] = { ok: true, data: { id: 'producer-1' } };
}

const consumer = (
  id: string,
  speakerId: string,
  kind: VoiceConsumerInfo['kind'] = 'audio',
): VoiceConsumerInfo => ({
  id,
  producerId: `p-${kind}-${speakerId}`,
  speakerId,
  kind,
  rtpParameters: {},
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('VoiceClient', () => {
  it('joins, produces a paused microphone and toggles push-to-talk', async () => {
    const { client, requests, device, transports } = setup();
    await client.join();

    expect(device.load).toHaveBeenCalledWith({ routerRtpCapabilities: { codecs: [] } });
    expect(device.createSendTransport).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'send', iceServers: joinResponse.iceServers }),
    );
    expect(requests.map(([e]) => e)).toEqual(['voice:join', 'voice:ready', 'voice:produce']);
    expect(requests[1]![1]).toEqual({ rtpCapabilities: { codecs: ['opus'] } });
    expect(requests[2]![1]).toEqual({ kind: 'audio', rtpParameters: { codecs: [] }, paused: true });

    const state = client.getState();
    expect(state).toMatchObject({ status: 'connected', micAvailable: true, transmitting: false });
    const producer = transports[0]!.producer!;
    expect(producer.paused).toBe(true);

    client.setPushing(true);
    await flush();
    expect(producer.paused).toBe(false);
    expect(client.getState().transmitting).toBe(true);
    expect(requests.at(-1)).toEqual(['voice:setPaused', { paused: false }]);

    client.setPushing(false);
    await flush();
    expect(producer.paused).toBe(true);
    expect(requests.at(-1)).toEqual(['voice:setPaused', { paused: true }]);

    client.setMode('open');
    await flush();
    expect(producer.paused).toBe(false);
    client.setSelfMuted(true);
    await flush();
    expect(producer.paused).toBe(true);
  });

  it('mutes while deafened and undeafens when unmuting', async () => {
    const { client, transports } = setup();
    await client.join();
    client.setMode('open');
    await flush();
    const producer = transports[0]!.producer!;
    expect(producer.paused).toBe(false);

    client.setDeafened(true);
    await flush();
    expect(producer.paused).toBe(true);
    expect(client.getState().transmitting).toBe(false);

    client.setDeafened(false);
    await flush();
    expect(producer.paused).toBe(false);

    client.setDeafened(true);
    client.setSelfMuted(false);
    await flush();
    expect(client.getState()).toMatchObject({ deafened: false, transmitting: true });
  });

  it('connects transports through the server', async () => {
    const { client, requests, transports } = setup();
    await client.join();
    const callback = vi.fn();
    transports[1]!.emit('connect', { dtlsParameters: { role: 'client' } }, callback, vi.fn());
    await flush();
    expect(requests).toContainEqual([
      'voice:connectTransport',
      { transportId: 'recv', dtlsParameters: { role: 'client' } },
    ]);
    expect(callback).toHaveBeenCalled();
  });

  it('plays consumers with per-speaker volume and deafen', async () => {
    const { client, server, audios, transports } = setup();
    client.setVolume('b', 0.5);
    await client.join();

    server('voice:consumer', consumer('c1', 'b'));
    server('voice:consumer', consumer('c2', 'c'));
    await flush();
    expect(audios).toHaveLength(2);
    expect(audios[0]).toMatchObject({ volume: 0.5, muted: false });
    expect(audios[0]!.play).toHaveBeenCalled();
    expect(client.getState().hearing).toEqual(['b', 'c']);

    client.setDeafened(true);
    expect(audios.every((a) => a.muted)).toBe(true);
    client.setVolume('c', 0.2);
    expect(audios[1]!.volume).toBe(0.2);

    server('voice:consumerClosed', { consumerId: 'c1' });
    expect(transports[1]!.consumers[0]!.closed).toBe(true);
    expect(audios[0]!.srcObject).toBeNull();
    expect(client.getState().hearing).toEqual(['c']);

    server('voice:speaking', { playerIds: ['c'] });
    expect(client.getState().speaking).toEqual(['c']);
  });

  it('falls back to listen-only without a microphone', async () => {
    const { client, requests } = setup({ mic: false });
    await client.join();
    expect(client.getState()).toMatchObject({ status: 'connected', micAvailable: false });
    expect(client.getState().error).toMatch(/only listen/);
    expect(requests.map(([e]) => e)).not.toContain('voice:produce');
  });

  it('reports join failures and resets', async () => {
    const { client, responses } = setup();
    responses['voice:join'] = {
      ok: false,
      error: { code: 'VOICE_UNAVAILABLE', message: 'Voice is unavailable' },
    };
    await client.join();
    expect(client.getState()).toMatchObject({
      status: 'idle',
      error: 'Voice is unavailable',
    });
  });

  it('cleans up when the server ends voice', async () => {
    const { client, transports, micTrack, server, audios } = setup();
    await client.join();
    server('voice:consumer', consumer('c1', 'b'));
    await flush();

    server('voice:ended', { reason: 'unavailable' });
    expect(transports.every((t) => t.closed)).toBe(true);
    expect(transports[0]!.producer!.closed).toBe(true);
    expect(micTrack.stop).toHaveBeenCalled();
    expect(audios[0]!.pause).toHaveBeenCalled();
    expect(client.getState()).toMatchObject({
      status: 'idle',
      hearing: [],
      error: 'The voice server is unavailable.',
    });
  });

  it('stays in voice while active and rejoins with backoff after errors', async () => {
    vi.useFakeTimers();
    try {
      const { client, requests, responses, server } = setup();
      const joins = () => requests.filter(([e]) => e === 'voice:join').length;
      responses['voice:join'] = {
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: 'Unexpected error' },
      };
      client.setActive(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(joins()).toBe(1);
      expect(client.getState()).toMatchObject({ status: 'idle', error: 'Unexpected error' });

      await vi.advanceTimersByTimeAsync(1000);
      expect(joins()).toBe(2);
      await vi.advanceTimersByTimeAsync(1999);
      expect(joins()).toBe(2);

      responses['voice:join'] = { ok: true, data: joinResponse };
      await vi.advanceTimersByTimeAsync(1);
      expect(joins()).toBe(3);
      expect(client.getState().status).toBe('connected');

      // Success resets the backoff.
      server('voice:ended', { reason: 'unavailable' });
      await vi.advanceTimersByTimeAsync(1000);
      expect(joins()).toBe(4);
      expect(client.getState()).toMatchObject({ status: 'connected', error: undefined });

      client.setActive(false);
      expect(client.getState().status).toBe('idle');
      server('voice:ended', { reason: 'unavailable' });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(joins()).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejoins when a transport fails', async () => {
    vi.useFakeTimers();
    try {
      const { client, requests, transports } = setup();
      client.setActive(true);
      await vi.advanceTimersByTimeAsync(0);
      transports[0]!.emit('connectionstatechange', 'failed');
      expect(client.getState()).toMatchObject({
        status: 'idle',
        error: 'Voice connection lost.',
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(requests.filter(([e]) => e === 'voice:join')).toHaveLength(2);
      expect(client.getState().status).toBe('connected');
      client.setActive(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('restarts ICE when a transport disconnects', async () => {
    const { client, requests, responses, transports } = setup();
    responses['voice:restartIce'] = { ok: true, data: { iceParameters: { ufrag: 'x' } } };
    await client.join();
    const restart = vi.fn(() => Promise.resolve());
    (transports[0] as unknown as { restartIce: typeof restart }).restartIce = restart;
    transports[0]!.emit('connectionstatechange', 'disconnected');
    await flush();
    expect(requests).toContainEqual(['voice:restartIce', { transportId: 'send' }]);
    expect(restart).toHaveBeenCalledWith({ iceParameters: { ufrag: 'x' } });
  });

  it('offers no camera when the server has video disabled', async () => {
    const { client, requests } = setup();
    await client.join();
    expect(client.getState().videoSupported).toBe(false);
    await client.startCamera();
    expect(client.getState().cameraOn).toBe(false);
    expect(requests.filter(([e]) => e === 'voice:produce')).toHaveLength(1);
  });

  it('turns the camera on and off with simulcast', async () => {
    const { client, requests, responses, transports, cameraTracks } = setup();
    withVideo(responses);
    await client.join();
    expect(client.getState().videoSupported).toBe(true);

    await client.startCamera();
    expect(requests.at(-1)).toEqual([
      'voice:produce',
      { kind: 'video', rtpParameters: { codecs: [] }, paused: false },
    ]);
    expect(transports[0]!.produced.at(-1)!.encodings).toEqual(simulcastEncodings(900_000));
    expect(client.getState()).toMatchObject({ cameraOn: true, localVideo: cameraTracks[0] });

    await client.stopCamera();
    expect(requests.at(-1)).toEqual(['voice:stopVideo', undefined]);
    expect(transports[0]!.producers.at(-1)!.closed).toBe(true);
    expect(cameraTracks[0]!.stop).toHaveBeenCalled();
    expect(client.getState()).toMatchObject({ cameraOn: false, localVideo: undefined });
  });

  it('reports a missing camera', async () => {
    const { client, responses } = setup({ camera: false });
    withVideo(responses);
    await client.join();
    await client.startCamera();
    expect(client.getState()).toMatchObject({ cameraOn: false, error: 'No camera access.' });
  });

  it('turns the camera off when the storyteller forbids video', async () => {
    const { client, responses, cameraTracks } = setup();
    withVideo(responses);
    await client.join();
    await client.startCamera();
    client.setVideoAllowed(false);
    expect(client.getState().cameraOn).toBe(false);
    expect(cameraTracks[0]!.stop).toHaveBeenCalled();
    await client.startCamera();
    expect(client.getState().cameraOn).toBe(false);
  });

  it('switches cameras and remembers the choice', async () => {
    const { client, responses, transports, cameraTracks, getUserMedia } = setup();
    withVideo(responses);
    await client.join();
    await client.startCamera();
    await client.setCameraDevice('cam-b');
    expect(getUserMedia).toHaveBeenLastCalledWith(
      expect.objectContaining({ video: expect.objectContaining({ deviceId: { exact: 'cam-b' } }) }),
    );
    expect(transports[0]!.producers.at(-1)!.track).toBe(cameraTracks[1]);
    expect(cameraTracks[0]!.stop).toHaveBeenCalled();
    expect(client.getState().localVideo).toBe(cameraTracks[1]);
    expect(setup().client.getState().cameraDeviceId).toBe('cam-b');
  });

  it('turns the camera back on after rejoining', async () => {
    const { client, responses } = setup();
    withVideo(responses);
    await client.join();
    await client.startCamera();
    client.teardown();
    expect(client.getState().cameraOn).toBe(false);
    await client.join();
    expect(client.getState().cameraOn).toBe(true);
  });

  it('receives videos and asks for the size of the largest tile', async () => {
    const { client, server, requests, audios } = setup();
    await client.join();
    server('voice:consumer', consumer('v1', 'b', 'video'));
    await flush();
    expect(audios).toHaveLength(0);
    expect(client.getState().hearing).toEqual([]);
    expect(client.getState().videos).toEqual([
      { consumerId: 'v1', speakerId: 'b', track: { id: 'track-v1' } },
    ]);
    const tiles = () => requests.filter(([e]) => e === 'voice:setVideoTile').map(([, p]) => p);
    expect(tiles()).toEqual([]);

    client.reportTile('seat', 'v1', 90);
    client.reportTile('stage', 'v1', 301);
    client.reportTile('seat', 'v1', 95);
    expect(tiles()).toEqual([
      { consumerId: 'v1', height: 100 },
      { consumerId: 'v1', height: 320 },
    ]);

    client.setPageVisible(false);
    expect(tiles().at(-1)).toEqual({ consumerId: 'v1', height: 0 });
    client.setPageVisible(true);
    client.reportTile('stage', undefined);
    expect(tiles().at(-1)).toEqual({ consumerId: 'v1', height: 100 });

    server('voice:consumerClosed', { consumerId: 'v1' });
    expect(client.getState().videos).toEqual([]);
  });

  it('remembers talk mode and volumes', () => {
    const first = setup().client;
    first.setMode('open');
    first.setVolume('b', 0.3);
    const second = setup().client;
    expect(second.getState()).toMatchObject({ mode: 'open', volumes: { b: 0.3 } });
  });
});

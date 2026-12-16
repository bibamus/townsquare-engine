import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AckResponse, VoiceConsumerInfo, VoiceJoinResponse } from '@townsquare/shared';
import type { types } from 'mediasoup-client';
import type { VoiceServerEvent, VoiceSignal } from '../useRoomConnection.js';
import { VoiceClient, type AudioSink } from './voice-client.js';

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
  consumers: { id: string; closed: boolean; track: unknown; close: () => void }[] = [];
  constructor(public id: string) {
    super();
  }
  async produce(options: { track: unknown; appData: { paused: boolean } }) {
    await new Promise<string>((resolve, reject) =>
      this.emit(
        'produce',
        { kind: 'audio', rtpParameters: { codecs: [] }, appData: options.appData },
        ({ id }: { id: string }) => resolve(id),
        reject,
      ),
    );
    this.producer = new FakeProducer(options.track);
    return this.producer;
  }
  consume(options: { id: string }) {
    const consumer = {
      id: options.id,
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
};

function setup({ mic = true }: { mic?: boolean } = {}) {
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
  const getUserMedia = vi.fn(() =>
    mic
      ? Promise.resolve({ getAudioTracks: () => [micTrack] } as unknown as MediaStream)
      : Promise.reject(new Error('denied')),
  );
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
  return { client, signal, server, requests, responses, device, transports, micTrack, audios };
}

const consumer = (id: string, speakerId: string): VoiceConsumerInfo => ({
  id,
  producerId: `p-${speakerId}`,
  speakerId,
  kind: 'audio',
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
    expect(requests[2]![1]).toEqual({ rtpParameters: { codecs: [] }, paused: true });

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

  it('cleans up on leave and when the server ends voice', async () => {
    const { client, requests, transports, micTrack, server, audios } = setup();
    await client.join();
    server('voice:consumer', consumer('c1', 'b'));
    await flush();

    await client.leave();
    expect(requests.at(-1)).toEqual(['voice:leave', undefined]);
    expect(transports.every((t) => t.closed)).toBe(true);
    expect(transports[0]!.producer!.closed).toBe(true);
    expect(micTrack.stop).toHaveBeenCalled();
    expect(audios[0]!.pause).toHaveBeenCalled();
    expect(client.getState()).toMatchObject({ status: 'idle', hearing: [] });

    await client.join();
    server('voice:ended', { reason: 'replaced' });
    expect(client.getState()).toMatchObject({
      status: 'idle',
      error: 'Voice was opened in another tab.',
    });
  });

  it('restarts ICE when a transport fails', async () => {
    const { client, requests, responses, transports } = setup();
    responses['voice:restartIce'] = { ok: true, data: { iceParameters: { ufrag: 'x' } } };
    await client.join();
    const restart = vi.fn(() => Promise.resolve());
    (transports[0] as unknown as { restartIce: typeof restart }).restartIce = restart;
    transports[0]!.emit('connectionstatechange', 'failed');
    await flush();
    expect(requests).toContainEqual(['voice:restartIce', { transportId: 'send' }]);
    expect(restart).toHaveBeenCalledWith({ iceParameters: { ufrag: 'x' } });
  });

  it('remembers talk mode and volumes', () => {
    const first = setup().client;
    first.setMode('open');
    first.setVolume('b', 0.3);
    const second = setup().client;
    expect(second.getState()).toMatchObject({ mode: 'open', volumes: { b: 0.3 } });
  });
});

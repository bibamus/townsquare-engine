import type {
  AckResponse,
  ClientToServerEvents,
  VoiceConsumerInfo,
  VoiceJoinResponse,
  VoiceTransportOptions,
} from '@townsquare/shared';
import type { types } from 'mediasoup-client';
import type { VoiceSignal } from '../useRoomConnection.js';

export type TalkMode = 'push' | 'open';

export type VoiceStatus = 'idle' | 'connecting' | 'connected';

export interface VoiceClientState {
  status: VoiceStatus;
  error: string | undefined;
  /** We have a microphone track (false: listen-only). */
  micAvailable: boolean;
  /** Our own mute toggle. */
  selfMuted: boolean;
  /** Everything we receive is silenced. */
  deafened: boolean;
  mode: TalkMode;
  /** The push-to-talk key or button is held. */
  pushing: boolean;
  /** We are currently sending audio. */
  transmitting: boolean;
  /** Participant IDs currently speaking (as far as we may know). */
  speaking: string[];
  /** Speakers we are receiving audio from. */
  hearing: string[];
  inputDeviceId: string | undefined;
  outputDeviceId: string | undefined;
  /** Per-speaker volume, 0..1 (default 1). */
  volumes: Record<string, number>;
}

/** The subset of `HTMLAudioElement` the client uses. */
export interface AudioSink {
  srcObject: MediaProvider | null;
  volume: number;
  muted: boolean;
  autoplay: boolean;
  play(): Promise<void>;
  pause(): void;
  setSinkId?: (id: string) => Promise<void>;
}

export interface VoiceClientDeps {
  createDevice?: () => types.Device | Promise<types.Device>;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createAudio?: () => AudioSink;
  createStream?: (tracks: MediaStreamTrack[]) => MediaProvider;
}

interface Settings {
  mode: TalkMode;
  inputDeviceId?: string;
  outputDeviceId?: string;
  volumes: Record<string, number>;
}

const SETTINGS_KEY = 'townsquare.voice.settings';

function loadSettings(): Settings {
  try {
    const raw = globalThis.localStorage?.getItem(SETTINGS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Settings>) : {};
    return {
      mode: parsed.mode === 'open' ? 'open' : 'push',
      inputDeviceId: typeof parsed.inputDeviceId === 'string' ? parsed.inputDeviceId : undefined,
      outputDeviceId: typeof parsed.outputDeviceId === 'string' ? parsed.outputDeviceId : undefined,
      volumes:
        parsed.volumes && typeof parsed.volumes === 'object'
          ? (parsed.volumes as Record<string, number>)
          : {},
    };
  } catch {
    return { mode: 'push', volumes: {} };
  }
}

function saveSettings(settings: Settings): void {
  try {
    globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage may be unavailable (private mode); settings then last for the session only.
  }
}

interface Receiver {
  consumer: types.Consumer;
  speakerId: string;
  audio: AudioSink;
}

function micConstraints(deviceId: string | undefined): MediaStreamConstraints {
  return {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
    video: false,
  };
}

/**
 * Browser side of voice: a mediasoup-client device with one send and one receive transport.
 * Which audio we receive is decided by the server (channels); this class only plays it.
 */
export class VoiceClient {
  private state: VoiceClientState;
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe: (() => void)[] = [];
  private sendTransport: types.Transport | undefined;
  private recvTransport: types.Transport | undefined;
  private producer: types.Producer | undefined;
  private micTrack: MediaStreamTrack | undefined;
  private readonly receivers = new Map<string, Receiver>();
  private pendingConsumers: VoiceConsumerInfo[] = [];
  /** Bumped on every join / teardown so stale async work can bail out. */
  private session = 0;
  private settings: Settings;
  private readonly deps: Required<VoiceClientDeps>;

  constructor(
    private readonly signal: VoiceSignal,
    deps: VoiceClientDeps = {},
  ) {
    this.deps = {
      // Loaded on demand: mediasoup-client is only needed once someone joins voice.
      createDevice:
        deps.createDevice ??
        (async () => {
          const { Device } = await import('mediasoup-client');
          return new Device();
        }),
      getUserMedia:
        deps.getUserMedia ??
        ((constraints) => {
          if (!navigator.mediaDevices?.getUserMedia) {
            return Promise.reject(new Error('Microphone access is not supported'));
          }
          return navigator.mediaDevices.getUserMedia(constraints);
        }),
      createAudio: deps.createAudio ?? (() => new Audio()),
      createStream: deps.createStream ?? ((tracks) => new MediaStream(tracks)),
    };
    this.settings = loadSettings();
    this.state = {
      status: 'idle',
      error: undefined,
      micAvailable: false,
      selfMuted: false,
      deafened: false,
      mode: this.settings.mode,
      pushing: false,
      transmitting: false,
      speaking: [],
      hearing: [],
      inputDeviceId: this.settings.inputDeviceId,
      outputDeviceId: this.settings.outputDeviceId,
      volumes: { ...this.settings.volumes },
    };
    this.unsubscribe.push(
      signal.subscribe('voice:consumer', (info) => void this.onConsumer(info)),
      signal.subscribe('voice:consumerClosed', ({ consumerId }) => this.closeReceiver(consumerId)),
      signal.subscribe('voice:speaking', ({ playerIds }) => this.update({ speaking: playerIds })),
      signal.subscribe('voice:ended', ({ reason }) => {
        this.teardown();
        this.update({
          error:
            reason === 'replaced'
              ? 'Voice was opened in another tab.'
              : 'The voice server is unavailable.',
        });
      }),
    );
  }

  getState(): VoiceClientState {
    return this.state;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Connect to voice. Resolves once connected (or failed: see `state.error`). */
  async join(): Promise<void> {
    if (this.state.status !== 'idle') return;
    const session = ++this.session;
    this.update({ status: 'connecting', error: undefined });
    try {
      const joined = await this.request<VoiceJoinResponse>('voice:join');
      if (session !== this.session) return;

      const device = await this.deps.createDevice();
      await device.load({
        routerRtpCapabilities: joined.routerRtpCapabilities as types.RtpCapabilities,
      });
      if (session !== this.session) return;

      const iceServers = joined.iceServers as RTCIceServer[];
      this.sendTransport = device.createSendTransport(
        this.transportOptions(joined.sendTransport, iceServers),
      );
      this.recvTransport = device.createRecvTransport(
        this.transportOptions(joined.recvTransport, iceServers),
      );
      this.wireTransport(this.sendTransport, session);
      this.wireTransport(this.recvTransport, session);
      this.sendTransport.on('produce', ({ rtpParameters, appData }, callback, errback) => {
        this.request<{ id: string }>('voice:produce', {
          rtpParameters,
          paused: appData.paused === true,
        }).then(({ id }) => callback({ id }), errback);
      });

      await this.request('voice:ready', { rtpCapabilities: device.rtpCapabilities });
      if (session !== this.session) return;
      this.update({ status: 'connected' });

      const pending = this.pendingConsumers;
      this.pendingConsumers = [];
      for (const info of pending) void this.onConsumer(info);

      await this.startMic(session);
    } catch (error) {
      if (session !== this.session) return;
      const message = error instanceof Error ? error.message : 'Could not connect to voice';
      this.teardown();
      this.update({ error: message });
      void this.signal.request('voice:leave');
    }
  }

  async leave(): Promise<void> {
    const wasActive = this.state.status !== 'idle';
    this.teardown();
    if (wasActive) await this.signal.request('voice:leave');
  }

  /** Drop all local media (e.g. after the socket disconnected); the server cleans up itself. */
  teardown(): void {
    this.session++;
    this.pendingConsumers = [];
    for (const id of [...this.receivers.keys()]) this.closeReceiver(id, false);
    this.producer?.close();
    this.producer = undefined;
    this.micTrack?.stop();
    this.micTrack = undefined;
    this.sendTransport?.close();
    this.recvTransport?.close();
    this.sendTransport = undefined;
    this.recvTransport = undefined;
    this.update({
      status: 'idle',
      micAvailable: false,
      transmitting: false,
      pushing: false,
      speaking: [],
      hearing: [],
    });
  }

  dispose(): void {
    this.teardown();
    for (const off of this.unsubscribe) off();
    this.listeners.clear();
  }

  setSelfMuted(selfMuted: boolean): void {
    this.update({ selfMuted });
    void this.applyTransmit();
  }

  setDeafened(deafened: boolean): void {
    this.update({ deafened });
    for (const receiver of this.receivers.values()) receiver.audio.muted = deafened;
  }

  setMode(mode: TalkMode): void {
    this.settings.mode = mode;
    saveSettings(this.settings);
    this.update({ mode, pushing: false });
    void this.applyTransmit();
  }

  /** Push-to-talk key or button pressed / released. */
  setPushing(pushing: boolean): void {
    if (this.state.pushing === pushing) return;
    this.update({ pushing });
    void this.applyTransmit();
  }

  setVolume(speakerId: string, volume: number): void {
    const clamped = Math.min(1, Math.max(0, volume));
    this.settings.volumes = { ...this.settings.volumes, [speakerId]: clamped };
    saveSettings(this.settings);
    this.update({ volumes: { ...this.settings.volumes } });
    for (const receiver of this.receivers.values()) {
      if (receiver.speakerId === speakerId) receiver.audio.volume = clamped;
    }
  }

  async setInputDevice(deviceId: string | undefined): Promise<void> {
    this.settings.inputDeviceId = deviceId;
    saveSettings(this.settings);
    this.update({ inputDeviceId: deviceId });
    if (this.state.status !== 'connected') return;
    const session = this.session;
    try {
      const stream = await this.deps.getUserMedia(micConstraints(deviceId));
      const track = stream.getAudioTracks()[0];
      if (!track || session !== this.session) {
        track?.stop();
        return;
      }
      if (this.producer) {
        await this.producer.replaceTrack({ track });
        this.micTrack?.stop();
        this.micTrack = track;
        this.update({ error: undefined });
      } else {
        track.stop();
        await this.startMic(session);
      }
    } catch (error) {
      this.update({ error: error instanceof Error ? error.message : 'Microphone unavailable' });
    }
  }

  async setOutputDevice(deviceId: string | undefined): Promise<void> {
    this.settings.outputDeviceId = deviceId;
    saveSettings(this.settings);
    this.update({ outputDeviceId: deviceId });
    await Promise.all(
      [...this.receivers.values()].map((r) =>
        r.audio.setSinkId?.(deviceId ?? '').catch(() => undefined),
      ),
    );
  }

  private wantsTransmit(): boolean {
    const { selfMuted, mode, pushing } = this.state;
    return !selfMuted && (mode === 'open' || pushing);
  }

  private async applyTransmit(): Promise<void> {
    const producer = this.producer;
    if (!producer || producer.closed) return;
    const transmit = this.wantsTransmit();
    if (transmit === !producer.paused) return;
    if (transmit) producer.resume();
    else producer.pause();
    this.update({ transmitting: transmit });
    await this.signal.request('voice:setPaused', { paused: !transmit });
  }

  private async startMic(session: number): Promise<void> {
    let track: MediaStreamTrack | undefined;
    try {
      const stream = await this.deps.getUserMedia(micConstraints(this.settings.inputDeviceId));
      track = stream.getAudioTracks()[0];
    } catch {
      track = undefined;
    }
    if (session !== this.session) {
      track?.stop();
      return;
    }
    if (!track || !this.sendTransport) {
      this.update({ micAvailable: false, error: 'No microphone access: you can only listen.' });
      return;
    }
    const paused = !this.wantsTransmit();
    const producer = await this.sendTransport.produce({
      track,
      stopTracks: false,
      zeroRtpOnPause: true,
      disableTrackOnPause: true,
      codecOptions: { opusStereo: false, opusDtx: true, opusFec: true },
      appData: { paused },
    });
    if (session !== this.session) {
      producer.close();
      track.stop();
      return;
    }
    if (paused) producer.pause();
    this.producer = producer;
    this.micTrack = track;
    producer.on('trackended', () =>
      this.update({ error: 'The microphone was disconnected.', transmitting: false }),
    );
    this.update({ micAvailable: true, transmitting: !paused });
    // Settings may have changed while the producer was being created.
    await this.applyTransmit();
  }

  private async onConsumer(info: VoiceConsumerInfo): Promise<void> {
    if (!this.recvTransport || this.state.status !== 'connected') {
      if (this.state.status === 'connecting') this.pendingConsumers.push(info);
      return;
    }
    const session = this.session;
    const consumer = await this.recvTransport.consume({
      id: info.id,
      producerId: info.producerId,
      kind: info.kind,
      rtpParameters: info.rtpParameters as types.RtpParameters,
    });
    if (session !== this.session) {
      consumer.close();
      return;
    }
    const audio = this.deps.createAudio();
    audio.autoplay = true;
    audio.srcObject = this.deps.createStream([consumer.track]);
    audio.volume = this.state.volumes[info.speakerId] ?? 1;
    audio.muted = this.state.deafened;
    this.receivers.set(info.id, { consumer, speakerId: info.speakerId, audio });
    this.updateHearing();
    if (this.state.outputDeviceId) {
      await audio.setSinkId?.(this.state.outputDeviceId).catch(() => undefined);
    }
    // Autoplay can be blocked until the user interacts; joining voice is a click, so this is rare.
    audio.play().catch(() => undefined);
  }

  private closeReceiver(consumerId: string, notify = true): void {
    const receiver = this.receivers.get(consumerId);
    if (!receiver) return;
    this.receivers.delete(consumerId);
    receiver.consumer.close();
    receiver.audio.pause();
    receiver.audio.srcObject = null;
    if (notify) this.updateHearing();
  }

  private updateHearing(): void {
    const hearing = [...new Set([...this.receivers.values()].map((r) => r.speakerId))];
    this.update({ hearing });
  }

  private transportOptions(
    options: VoiceTransportOptions,
    iceServers: RTCIceServer[],
  ): types.TransportOptions {
    return {
      id: options.id,
      iceParameters: options.iceParameters as types.IceParameters,
      iceCandidates: options.iceCandidates as types.IceCandidate[],
      dtlsParameters: options.dtlsParameters as types.DtlsParameters,
      iceServers,
    };
  }

  private wireTransport(transport: types.Transport, session: number): void {
    transport.on('connect', ({ dtlsParameters }, callback, errback) => {
      this.request('voice:connectTransport', { transportId: transport.id, dtlsParameters }).then(
        () => callback(),
        errback,
      );
    });
    transport.on('connectionstatechange', (state) => {
      if (session !== this.session) return;
      if (state === 'failed' || state === 'disconnected') void this.restartIce(transport, session);
    });
  }

  private async restartIce(transport: types.Transport, session: number): Promise<void> {
    try {
      const { iceParameters } = await this.request<{ iceParameters: unknown }>('voice:restartIce', {
        transportId: transport.id,
      });
      if (session !== this.session || transport.closed) return;
      await transport.restartIce({ iceParameters: iceParameters as types.IceParameters });
    } catch {
      if (session === this.session) this.update({ error: 'Voice connection lost.' });
    }
  }

  private async request<T = undefined>(
    event: keyof ClientToServerEvents,
    payload?: unknown,
  ): Promise<T> {
    const response: AckResponse<T> = await this.signal.request<T>(event, payload);
    if (!response.ok) throw new Error(response.error.message);
    return response.data as T;
  }

  private update(patch: Partial<VoiceClientState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}

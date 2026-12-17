import type {
  AckResponse,
  ClientToServerEvents,
  VoiceConsumerInfo,
  VoiceJoinResponse,
  VoiceTransportOptions,
  VoiceVideoOptions,
} from '@townsquare/shared';
import { VIDEO_TILE_MAX_HEIGHT } from '@townsquare/shared';
import type { types } from 'mediasoup-client';
import type { VoiceSignal } from '../useRoomConnection.js';

export type TalkMode = 'push' | 'open';

export type VoiceStatus = 'idle' | 'connecting' | 'connected';

/** Camera video of another participant that we receive. */
export interface RemoteVideo {
  consumerId: string;
  speakerId: string;
  track: MediaStreamTrack;
}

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
  /** The server supports camera video (known once connected). */
  videoSupported: boolean;
  /** Our camera is being turned on. */
  cameraStarting: boolean;
  /** We are sending camera video. */
  cameraOn: boolean;
  cameraDeviceId: string | undefined;
  /** Our own camera track, for the local preview. */
  localVideo: MediaStreamTrack | undefined;
  /** Cameras we receive (the server decides whose, by channel). */
  videos: RemoteVideo[];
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
  cameraDeviceId?: string;
  volumes: Record<string, number>;
}

const SETTINGS_KEY = 'townsquare.voice.settings';
/** Rejoin delays after errors: doubling from the base up to the maximum. */
const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 30_000;

function loadSettings(): Settings {
  try {
    const raw = globalThis.localStorage?.getItem(SETTINGS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Settings>) : {};
    return {
      mode: parsed.mode === 'open' ? 'open' : 'push',
      inputDeviceId: typeof parsed.inputDeviceId === 'string' ? parsed.inputDeviceId : undefined,
      outputDeviceId: typeof parsed.outputDeviceId === 'string' ? parsed.outputDeviceId : undefined,
      cameraDeviceId: typeof parsed.cameraDeviceId === 'string' ? parsed.cameraDeviceId : undefined,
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
  /** Audio only; videos are shown by tiles. */
  audio: AudioSink | undefined;
}

function cameraConstraints(deviceId: string | undefined): MediaStreamConstraints {
  return {
    audio: false,
    video: {
      width: { ideal: 640 },
      height: { ideal: 360 },
      frameRate: { ideal: 24, max: 30 },
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  };
}

/** Three simulcast layers (1/4, 1/2 and full resolution) sharing the server's bitrate cap. */
export function simulcastEncodings(maxBitrate: number): RTCRtpEncodingParameters[] {
  return [
    { scaleResolutionDownBy: 4, maxBitrate: Math.round(maxBitrate * 0.12) },
    { scaleResolutionDownBy: 2, maxBitrate: Math.round(maxBitrate * 0.28) },
    { scaleResolutionDownBy: 1, maxBitrate: Math.round(maxBitrate * 0.6) },
  ].map((e) => ({ ...e, scalabilityMode: 'L1T3' }));
}

/** Tile heights are rounded up so that small layout changes don't cause requests. */
function quantizeHeight(height: number): number {
  if (!(height > 0)) return 0;
  return Math.min(VIDEO_TILE_MAX_HEIGHT, Math.ceil(height / 20) * 20);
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
 * Browser side of voice and video: a mediasoup-client device with one send and one receive
 * transport. Which audio and video we receive is decided by the server (channels); this class
 * plays the audio and hands the video tracks to tiles.
 */
export class VoiceClient {
  private state: VoiceClientState;
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribe: (() => void)[] = [];
  private sendTransport: types.Transport | undefined;
  private recvTransport: types.Transport | undefined;
  private producer: types.Producer | undefined;
  private micTrack: MediaStreamTrack | undefined;
  private videoProducer: types.Producer | undefined;
  private cameraTrack: MediaStreamTrack | undefined;
  private videoOptions: VoiceVideoOptions | undefined;
  /** The user wants the camera on; survives reconnects (but not leaving voice). */
  private cameraWanted = false;
  /** The storyteller allows video in the room. */
  private videoAllowed = true;
  /** Tiles currently showing a received video, by tile ID. */
  private readonly tiles = new Map<string, { consumerId: string; height: number }>();
  /** Last height sent per video consumer (consumers start paused, i.e. `0`). */
  private readonly sentHeights = new Map<string, number>();
  private pageVisible = true;
  private readonly receivers = new Map<string, Receiver>();
  private pendingConsumers: VoiceConsumerInfo[] = [];
  /** Bumped on every join / teardown so stale async work can bail out. */
  private session = 0;
  /** Voice should be connected: join, and rejoin after errors. */
  private active = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;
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
      videoSupported: false,
      cameraStarting: false,
      cameraOn: false,
      cameraDeviceId: this.settings.cameraDeviceId,
      localVideo: undefined,
      videos: [],
    };
    this.unsubscribe.push(
      signal.subscribe('voice:consumer', (info) => void this.onConsumer(info)),
      signal.subscribe('voice:consumerClosed', ({ consumerId }) => this.closeReceiver(consumerId)),
      signal.subscribe('voice:speaking', ({ playerIds }) => this.update({ speaking: playerIds })),
      signal.subscribe('voice:ended', ({ reason }) =>
        this.fail(
          reason === 'replaced'
            ? 'Voice chat was opened in another tab.'
            : 'The voice server is unavailable.',
        ),
      ),
    );
  }

  getState(): VoiceClientState {
    return this.state;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * While active, voice stays connected: it joins right away and rejoins (with backoff) after
   * errors. Deactivating drops all local media; the server cleans up when the socket goes away.
   */
  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    this.retries = 0;
    this.cancelRetry();
    if (active) void this.join();
    else this.teardown();
  }

  /** Connect to voice once. Resolves once connected (or failed: see `state.error`). */
  async join(): Promise<void> {
    if (this.state.status !== 'idle') return;
    const session = ++this.session;
    this.update({ status: 'connecting', error: undefined });
    try {
      const joined = await this.request<VoiceJoinResponse>('voice:join');
      if (session !== this.session) return;
      this.videoOptions = joined.video ?? undefined;
      this.update({ videoSupported: this.videoOptions !== undefined });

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
      this.sendTransport.on('produce', ({ kind, rtpParameters, appData }, callback, errback) => {
        this.request<{ id: string }>('voice:produce', {
          kind,
          rtpParameters,
          paused: appData.paused === true,
        }).then(({ id }) => callback({ id }), errback);
      });

      await this.request('voice:ready', { rtpCapabilities: device.rtpCapabilities });
      if (session !== this.session) return;
      this.retries = 0;
      this.update({ status: 'connected' });

      const pending = this.pendingConsumers;
      this.pendingConsumers = [];
      for (const info of pending) void this.onConsumer(info);

      await this.startMic(session);
      // Turn the camera back on after a reconnect.
      if (session === this.session && this.cameraWanted) await this.startCamera();
    } catch (error) {
      if (session !== this.session) return;
      this.fail(error instanceof Error ? error.message : 'Could not connect to voice');
      void this.signal.request('voice:leave');
    }
  }

  /** Drops the voice session after an error and, while active, schedules a rejoin. */
  private fail(message: string): void {
    this.teardown();
    this.update({ error: message });
    if (!this.active || this.retryTimer) return;
    const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** this.retries);
    this.retries++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (this.active) void this.join();
    }, delay);
  }

  private cancelRetry(): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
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
    this.closeCamera();
    this.sentHeights.clear();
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
      cameraStarting: false,
      videos: [],
    });
  }

  dispose(): void {
    this.active = false;
    this.cancelRetry();
    this.teardown();
    for (const off of this.unsubscribe) off();
    this.listeners.clear();
  }

  setSelfMuted(selfMuted: boolean): void {
    // Unmuting while deafened also undeafens: deafened users never transmit.
    if (!selfMuted && this.state.deafened) this.setDeafened(false);
    this.update({ selfMuted });
    void this.applyTransmit();
  }

  /** Silences everything we receive and mutes the microphone. */
  setDeafened(deafened: boolean): void {
    this.update({ deafened });
    for (const receiver of this.receivers.values()) {
      if (receiver.audio) receiver.audio.muted = deafened;
    }
    void this.applyTransmit();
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
      if (receiver.speakerId === speakerId && receiver.audio) receiver.audio.volume = clamped;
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
        r.audio?.setSinkId?.(deviceId ?? '').catch(() => undefined),
      ),
    );
  }

  /** Turns the camera on (once connected, if the server and the storyteller allow video). */
  async startCamera(): Promise<void> {
    this.cameraWanted = true;
    if (this.state.status !== 'connected' || this.videoProducer || this.state.cameraStarting) {
      return;
    }
    if (!this.videoOptions || !this.videoAllowed || !this.sendTransport) {
      this.cameraWanted = false;
      return;
    }
    const session = this.session;
    const maxBitrate = this.videoOptions.maxBitrate;
    this.update({ cameraStarting: true, error: undefined });
    let track: MediaStreamTrack | undefined;
    try {
      const stream = await this.deps.getUserMedia(cameraConstraints(this.settings.cameraDeviceId));
      track = stream.getVideoTracks()[0];
    } catch {
      track = undefined;
    }
    if (session !== this.session) {
      track?.stop();
      return;
    }
    if (!track) {
      this.cameraWanted = false;
      this.update({ cameraStarting: false, error: 'No camera access.' });
      return;
    }
    if (!this.cameraWanted || !this.sendTransport) {
      track.stop();
      this.update({ cameraStarting: false });
      return;
    }
    let producer: types.Producer;
    try {
      producer = await this.sendTransport.produce({
        track,
        stopTracks: false,
        encodings: simulcastEncodings(maxBitrate),
        codecOptions: { videoGoogleStartBitrate: 1000 },
        appData: {},
      });
    } catch (error) {
      track.stop();
      if (session !== this.session) return;
      this.cameraWanted = false;
      this.update({
        cameraStarting: false,
        error: error instanceof Error ? error.message : 'Could not start the camera',
      });
      return;
    }
    if (session !== this.session || !this.cameraWanted) {
      producer.close();
      track.stop();
      if (session === this.session) {
        this.update({ cameraStarting: false });
        void this.signal.request('voice:stopVideo');
      }
      return;
    }
    this.videoProducer = producer;
    this.cameraTrack = track;
    producer.on('trackended', () => {
      void this.stopCamera();
      this.update({ error: 'The camera was disconnected.' });
    });
    this.update({ cameraStarting: false, cameraOn: true, localVideo: track });
  }

  async stopCamera(): Promise<void> {
    this.cameraWanted = false;
    const wasOn = this.closeCamera();
    if (wasOn && this.state.status === 'connected') await this.signal.request('voice:stopVideo');
  }

  /** The storyteller allows / forbids video; forbidding turns our camera off (the server did). */
  setVideoAllowed(allowed: boolean): void {
    this.videoAllowed = allowed;
    if (allowed) return;
    this.cameraWanted = false;
    this.closeCamera();
  }

  async setCameraDevice(deviceId: string | undefined): Promise<void> {
    this.settings.cameraDeviceId = deviceId;
    saveSettings(this.settings);
    this.update({ cameraDeviceId: deviceId });
    const producer = this.videoProducer;
    if (!producer) return;
    const session = this.session;
    try {
      const stream = await this.deps.getUserMedia(cameraConstraints(deviceId));
      const track = stream.getVideoTracks()[0];
      if (!track || session !== this.session || producer !== this.videoProducer) {
        track?.stop();
        return;
      }
      await producer.replaceTrack({ track });
      this.cameraTrack?.stop();
      this.cameraTrack = track;
      this.update({ localVideo: track, error: undefined });
    } catch (error) {
      this.update({ error: error instanceof Error ? error.message : 'Camera unavailable' });
    }
  }

  /**
   * A tile shows the video of `consumerId` at `height` device pixels (`0`: hidden); `undefined`
   * removes the tile. The server forwards each video at the size of its largest tile.
   */
  reportTile(tileId: string, consumerId: string | undefined, height = 0): void {
    if (consumerId === undefined) this.tiles.delete(tileId);
    else this.tiles.set(tileId, { consumerId, height });
    this.flushTiles();
  }

  /** Hidden pages (background tabs) receive no video. */
  setPageVisible(visible: boolean): void {
    this.pageVisible = visible;
    this.flushTiles();
  }

  private closeCamera(): boolean {
    const producer = this.videoProducer;
    this.videoProducer = undefined;
    producer?.close();
    this.cameraTrack?.stop();
    this.cameraTrack = undefined;
    if (this.state.cameraOn || this.state.localVideo) {
      this.update({ cameraOn: false, localVideo: undefined });
    }
    return producer !== undefined;
  }

  private flushTiles(): void {
    if (this.state.status !== 'connected') return;
    const wanted = new Map<string, number>();
    for (const [id, receiver] of this.receivers) {
      if (receiver.consumer.kind === 'video') wanted.set(id, 0);
    }
    if (this.pageVisible) {
      for (const { consumerId, height } of this.tiles.values()) {
        const current = wanted.get(consumerId);
        if (current !== undefined)
          wanted.set(consumerId, Math.max(current, quantizeHeight(height)));
      }
    }
    for (const [consumerId, height] of wanted) {
      if ((this.sentHeights.get(consumerId) ?? 0) === height) continue;
      this.sentHeights.set(consumerId, height);
      void this.signal.request('voice:setVideoTile', { consumerId, height });
    }
  }

  private wantsTransmit(): boolean {
    const { selfMuted, deafened, mode, pushing } = this.state;
    return !selfMuted && !deafened && (mode === 'open' || pushing);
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
    if (info.kind === 'video') {
      this.receivers.set(info.id, { consumer, speakerId: info.speakerId, audio: undefined });
      const video = { consumerId: info.id, speakerId: info.speakerId, track: consumer.track };
      this.update({
        videos: [...this.state.videos.filter((v) => v.speakerId !== info.speakerId), video],
      });
      this.flushTiles();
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
    // Autoplay may be blocked until the user interacts with the page (e.g. right after a reload).
    audio.play().catch(() => this.playOnInteraction(audio));
  }

  private playOnInteraction(audio: AudioSink): void {
    if (typeof window === 'undefined') return;
    const play = () => {
      window.removeEventListener('pointerdown', play, true);
      window.removeEventListener('keydown', play, true);
      if (audio.srcObject) audio.play().catch(() => undefined);
    };
    window.addEventListener('pointerdown', play, true);
    window.addEventListener('keydown', play, true);
  }

  private closeReceiver(consumerId: string, notify = true): void {
    const receiver = this.receivers.get(consumerId);
    if (!receiver) return;
    this.receivers.delete(consumerId);
    receiver.consumer.close();
    if (!receiver.audio) {
      this.sentHeights.delete(consumerId);
      if (notify)
        this.update({ videos: this.state.videos.filter((v) => v.consumerId !== consumerId) });
      return;
    }
    receiver.audio.pause();
    receiver.audio.srcObject = null;
    if (notify) this.updateHearing();
  }

  private updateHearing(): void {
    const hearing = [
      ...new Set([...this.receivers.values()].filter((r) => r.audio).map((r) => r.speakerId)),
    ];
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
      if (state === 'disconnected') void this.restartIce(transport, session);
      else if (state === 'failed') this.fail('Voice connection lost.');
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
      if (session === this.session) this.fail('Voice connection lost.');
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

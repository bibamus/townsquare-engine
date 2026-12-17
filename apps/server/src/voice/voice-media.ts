import * as mediasoup from 'mediasoup';
import type { types } from 'mediasoup';
import type {
  VoiceConsumerInfo,
  VoiceEndReason,
  VoiceMediaKind,
  VoiceTransportOptions,
  VoiceVideoOptions,
} from '@townsquare/shared';
import { AppError } from '../errors.js';

type Codecs = NonNullable<types.RouterOptions['mediaCodecs']>;

const AUDIO_CODECS: Codecs = [
  { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2 },
];
const VIDEO_CODECS: Codecs = [
  { kind: 'video', mimeType: 'video/VP8', clockRate: 90000 },
  {
    kind: 'video',
    mimeType: 'video/H264',
    clockRate: 90000,
    parameters: {
      'packetization-mode': 1,
      'profile-level-id': '42e01f',
      'level-asymmetry-allowed': 1,
    },
  },
];
/** Headroom on top of the camera bitrate for the microphone and RTCP. */
const AUDIO_BITRATE_MARGIN = 150_000;

/** dBvo above which a participant counts as speaking. */
const SPEAKING_THRESHOLD = -55;
const SPEAKING_INTERVAL_MS = 400;

const KINDS: VoiceMediaKind[] = ['audio', 'video'];

const NO_EVENTS: VoiceMediaEvents = {
  consumer: () => {},
  consumerClosed: () => {},
  speaking: () => {},
  ended: () => {},
  unavailable: () => {},
};

/**
 * Simulcast layer for a tile height in device pixels. Cameras send three layers at 1/4, 1/2
 * and full resolution (up to 360p).
 */
export function spatialLayerFor(height: number): number {
  if (height <= 120) return 0;
  if (height <= 240) return 1;
  return 2;
}

export interface VoiceMediaOptions {
  listenIp: string;
  announcedAddress: string | undefined;
  port: number;
  /** Camera video; `undefined` disables it. */
  video?: VoiceVideoOptions | undefined;
  /** Who may hear / see whom in a room, or `undefined` once the room is gone. */
  access: (roomCode: string) => VoiceAccess | undefined;
  log: {
    info(msg: string): void;
    warn(msg: string): void;
    error(obj: unknown, msg?: string): void;
  };
}

export interface VoiceAccess {
  has(participantId: string): boolean;
  canHear(listenerId: string, speakerId: string): boolean;
  canSee(viewerId: string, senderId: string): boolean;
}

/** Outgoing notifications, addressed to the socket that owns a voice session. */
export interface VoiceMediaEvents {
  consumer(socketId: string, consumer: VoiceConsumerInfo): void;
  consumerClosed(socketId: string, consumerId: string): void;
  speaking(roomCode: string, participantIds: string[]): void;
  ended(socketId: string, reason: VoiceEndReason): void;
  /** The media worker died; voice is unavailable until the server restarts. */
  unavailable(): void;
}

interface Peer {
  playerId: string;
  socketId: string;
  send: types.WebRtcTransport;
  recv: types.WebRtcTransport;
  producers: Partial<Record<VoiceMediaKind, types.Producer>>;
  rtpCapabilities: types.RtpCapabilities | undefined;
  /** By {@link consumerKey} (kind and sender ID). */
  consumers: Map<string, types.Consumer>;
}

interface MediaRoom {
  router: types.Router;
  observer: types.AudioLevelObserver;
  peers: Map<string, Peer>;
  speaking: string[];
}

export interface JoinedPeer {
  routerRtpCapabilities: unknown;
  sendTransport: VoiceTransportOptions;
  recvTransport: VoiceTransportOptions;
}

const consumerKey = (kind: VoiceMediaKind, senderId: string) => `${kind}:${senderId}`;

/**
 * Selective forwarding of voice audio and camera video with mediasoup: one worker, one WebRTC
 * server (a single UDP/TCP port) and one router per room. Each participant sends at most one
 * audio and one (simulcast) video producer; {@link sync} creates and closes consumers so that
 * media only flows where the room's voice rules allow it. Video consumers start paused and only
 * run while the receiver shows them ({@link setVideoTile}), at the layer that fits the tile.
 */
export class VoiceMedia {
  private readonly rooms = new Map<string, Promise<MediaRoom>>();
  /** Per-room queue: all media operations of a room run one after another. */
  private readonly queues = new Map<string, Promise<unknown>>();
  private alive = true;
  /** Set by the socket server. */
  events: VoiceMediaEvents = NO_EVENTS;

  private constructor(
    private readonly worker: types.Worker,
    private readonly webRtcServer: types.WebRtcServer,
    private readonly options: VoiceMediaOptions,
  ) {
    worker.on('died', (err) => {
      options.log.error(err, 'mediasoup worker died; voice chat is unavailable');
      this.alive = false;
      for (const code of this.rooms.keys()) void this.closeRoom(code, 'unavailable');
      this.events.unavailable();
    });
  }

  static async create(options: VoiceMediaOptions): Promise<VoiceMedia> {
    const worker = await mediasoup.createWorker({ logLevel: 'warn' });
    try {
      const listen = {
        ip: options.listenIp,
        announcedAddress: options.announcedAddress,
        port: options.port,
      };
      const webRtcServer = await worker.createWebRtcServer({
        listenInfos: [
          { protocol: 'udp', ...listen },
          { protocol: 'tcp', ...listen },
        ],
      });
      return new VoiceMedia(worker, webRtcServer, options);
    } catch (err) {
      worker.close();
      throw err;
    }
  }

  get available(): boolean {
    return this.alive;
  }

  /** Camera video is enabled and the media worker is running. */
  get videoAvailable(): boolean {
    return this.alive && this.options.video !== undefined;
  }

  /** Bound UDP / TCP ports (useful when configured with port 0). */
  async ports(): Promise<{ udp?: number; tcp?: number }> {
    const dump = await this.webRtcServer.dump();
    const ports: { udp?: number; tcp?: number } = {};
    for (const info of dump.udpSockets) ports.udp = info.port;
    for (const info of dump.tcpServers) ports.tcp = info.port;
    return ports;
  }

  join(roomCode: string, playerId: string, socketId: string): Promise<JoinedPeer> {
    return this.enqueue(roomCode, async () => {
      const room = await this.room(roomCode);
      const previous = room.peers.get(playerId);
      if (previous) {
        this.closePeer(roomCode, room, previous);
        if (previous.socketId !== socketId) this.events.ended(previous.socketId, 'replaced');
      }
      const appData = { playerId };
      const transportOptions: types.WebRtcTransportOptions = {
        webRtcServer: this.webRtcServer,
        enableUdp: true,
        enableTcp: true,
        preferUdp: true,
        appData,
      };
      const send = await room.router.createWebRtcTransport(transportOptions);
      let recv: types.WebRtcTransport;
      try {
        recv = await room.router.createWebRtcTransport(transportOptions);
      } catch (err) {
        send.close();
        throw err;
      }
      if (this.options.video) {
        await send
          .setMaxIncomingBitrate(this.options.video.maxBitrate + AUDIO_BITRATE_MARGIN)
          .catch((err: unknown) =>
            this.options.log.warn(`Cannot limit the incoming bitrate: ${String(err)}`),
          );
      }
      room.peers.set(playerId, {
        playerId,
        socketId,
        send,
        recv,
        producers: {},
        rtpCapabilities: undefined,
        consumers: new Map(),
      });
      return {
        routerRtpCapabilities: room.router.rtpCapabilities,
        sendTransport: transportInfo(send),
        recvTransport: transportInfo(recv),
      };
    });
  }

  /** The client can receive media; consumers follow with the next {@link sync}. */
  ready(roomCode: string, playerId: string, socketId: string, rtpCapabilities: unknown) {
    return this.withPeer(roomCode, playerId, socketId, (peer) => {
      peer.rtpCapabilities = rtpCapabilities as types.RtpCapabilities;
    });
  }

  connectTransport(
    roomCode: string,
    playerId: string,
    socketId: string,
    transportId: string,
    dtlsParameters: unknown,
  ) {
    return this.withPeer(roomCode, playerId, socketId, async (peer) => {
      await ownTransport(peer, transportId).connect({
        dtlsParameters: dtlsParameters as types.DtlsParameters,
      });
    });
  }

  produce(
    roomCode: string,
    playerId: string,
    socketId: string,
    rtpParameters: unknown,
    paused: boolean,
    kind: VoiceMediaKind = 'audio',
  ): Promise<string> {
    return this.withPeer(roomCode, playerId, socketId, async (peer, room) => {
      if (kind === 'video' && !this.options.video) {
        throw new AppError('NOT_ALLOWED', 'Video is not available on this server');
      }
      const current = peer.producers[kind];
      if (current && !current.closed) {
        throw new AppError('NOT_ALLOWED', `Already sending ${kind}`);
      }
      let producer: types.Producer;
      try {
        producer = await peer.send.produce({
          kind,
          rtpParameters: rtpParameters as types.RtpParameters,
          paused,
          appData: { playerId },
        });
      } catch (err) {
        throw new AppError('VALIDATION_ERROR', `Cannot send ${kind}: ${(err as Error).message}`);
      }
      peer.producers[kind] = producer;
      if (kind === 'audio') await room.observer.addProducer({ producerId: producer.id });
      return producer.id;
    });
  }

  /** Push-to-talk / self mute (or a paused camera). */
  setPaused(
    roomCode: string,
    playerId: string,
    socketId: string,
    paused: boolean,
    kind: VoiceMediaKind = 'audio',
  ) {
    return this.withPeer(roomCode, playerId, socketId, async (peer) => {
      const producer = peer.producers[kind];
      if (!producer || producer.closed) {
        throw new AppError('NOT_ALLOWED', kind === 'audio' ? 'Not sending audio' : 'Camera is off');
      }
      if (paused) await producer.pause();
      else await producer.resume();
    });
  }

  /** Turns the participant's camera off; `false` if it was not on. */
  stopVideo(roomCode: string, playerId: string, socketId: string): Promise<boolean> {
    return this.withPeer(roomCode, playerId, socketId, (peer) => closeVideoProducer(peer));
  }

  /** Turns every camera in the room off. */
  stopAllVideo(roomCode: string): Promise<void> {
    if (!this.rooms.has(roomCode)) return Promise.resolve();
    return this.enqueue(roomCode, async () => {
      const room = await this.room(roomCode);
      for (const peer of room.peers.values()) closeVideoProducer(peer);
    });
  }

  /**
   * The receiver shows this video at `height` device pixels (`0`: not visible). The consumer
   * is paused while hidden and otherwise gets the smallest simulcast layer that fits.
   */
  setVideoTile(
    roomCode: string,
    playerId: string,
    socketId: string,
    consumerId: string,
    height: number,
  ) {
    return this.withPeer(roomCode, playerId, socketId, async (peer) => {
      const consumer = [...peer.consumers.values()].find(
        (c) => c.id === consumerId && c.kind === 'video',
      );
      if (!consumer) throw new AppError('NOT_FOUND', 'Video not found');
      await applyTile(consumer, height);
    });
  }

  restartIce(roomCode: string, playerId: string, socketId: string, transportId: string) {
    return this.withPeer(roomCode, playerId, socketId, (peer) =>
      ownTransport(peer, transportId).restartIce(),
    );
  }

  /**
   * Ends the participant's voice session (only the given socket's, if set). The room's router
   * is closed once nobody is left in voice.
   */
  leave(roomCode: string, playerId: string, socketId?: string): Promise<boolean> {
    if (!this.rooms.has(roomCode)) return Promise.resolve(false);
    return this.enqueue(roomCode, async () => {
      const room = await this.room(roomCode);
      const peer = room.peers.get(playerId);
      if (!peer || (socketId !== undefined && peer.socketId !== socketId)) return false;
      this.closePeer(roomCode, room, peer);
      if (room.peers.size === 0) await this.closeRoomNow(roomCode, undefined);
      return true;
    });
  }

  /** Brings consumers in line with the room's voice rules; drops peers who left the room. */
  sync(roomCode: string): Promise<void> {
    if (!this.rooms.has(roomCode)) return Promise.resolve();
    return this.enqueue(roomCode, async () => {
      const access = this.options.access(roomCode);
      if (!access) {
        await this.closeRoomNow(roomCode, undefined);
        return;
      }
      const room = await this.room(roomCode);
      for (const peer of [...room.peers.values()]) {
        if (!access.has(peer.playerId)) this.closePeer(roomCode, room, peer);
      }
      if (room.peers.size === 0) {
        await this.closeRoomNow(roomCode, undefined);
        return;
      }
      for (const receiver of room.peers.values()) {
        for (const sender of room.peers.values()) {
          if (receiver === sender) continue;
          for (const kind of KINDS) {
            const key = consumerKey(kind, sender.playerId);
            const existing = receiver.consumers.get(key);
            const producer = sender.producers[kind];
            const wanted =
              receiver.rtpCapabilities !== undefined &&
              producer !== undefined &&
              !producer.closed &&
              (kind === 'audio'
                ? access.canHear(receiver.playerId, sender.playerId)
                : access.canSee(receiver.playerId, sender.playerId));
            if (existing && (!wanted || existing.producerId !== producer?.id)) {
              existing.close();
              receiver.consumers.delete(key);
              this.events.consumerClosed(receiver.socketId, existing.id);
            }
            if (wanted && !receiver.consumers.has(key)) {
              // One failing consumer must not keep the rest of the room out of sync.
              try {
                await this.consume(room, receiver, sender, kind, producer);
              } catch (err) {
                this.options.log.warn(
                  `Cannot forward ${kind} from ${sender.playerId} to ${receiver.playerId}: ${String(err)}`,
                );
              }
            }
          }
        }
      }
    });
  }

  /** Closes the room's router and every voice session in it. */
  closeRoom(roomCode: string, reason?: VoiceEndReason): Promise<void> {
    if (!this.rooms.has(roomCode)) return Promise.resolve();
    return this.enqueue(roomCode, () => this.closeRoomNow(roomCode, reason));
  }

  close(): void {
    this.alive = false;
    this.rooms.clear();
    this.worker.close();
  }

  private async closeRoomNow(roomCode: string, reason: VoiceEndReason | undefined) {
    const pending = this.rooms.get(roomCode);
    if (!pending) return;
    this.rooms.delete(roomCode);
    const room = await pending.catch(() => undefined);
    if (!room) return;
    if (reason) {
      for (const peer of room.peers.values()) this.events.ended(peer.socketId, reason);
    }
    room.peers.clear();
    room.router.close();
    if (room.speaking.length > 0) {
      room.speaking = [];
      this.events.speaking(roomCode, []);
    }
  }

  private async consume(
    room: MediaRoom,
    receiver: Peer,
    sender: Peer,
    kind: VoiceMediaKind,
    producer: types.Producer,
  ) {
    const rtpCapabilities = receiver.rtpCapabilities!;
    if (!room.router.canConsume({ producerId: producer.id, rtpCapabilities })) return;
    const key = consumerKey(kind, sender.playerId);
    const consumer = await receiver.recv.consume({
      producerId: producer.id,
      rtpCapabilities,
      // Video only flows once the receiver reports a visible tile.
      paused: kind === 'video',
      appData: { speakerId: sender.playerId },
    });
    receiver.consumers.set(key, consumer);
    const forget = (notify: boolean) => {
      if (receiver.consumers.get(key) !== consumer) return;
      receiver.consumers.delete(key);
      if (notify) this.events.consumerClosed(receiver.socketId, consumer.id);
    };
    consumer.on('producerclose', () => forget(true));
    consumer.on('transportclose', () => forget(false));
    this.events.consumer(receiver.socketId, {
      id: consumer.id,
      producerId: producer.id,
      speakerId: sender.playerId,
      kind,
      rtpParameters: consumer.rtpParameters,
    });
  }

  private closePeer(roomCode: string, room: MediaRoom, peer: Peer) {
    room.peers.delete(peer.playerId);
    // Closing the transports closes the producers and all consumers; receivers of the
    // producers get `producerclose` → `voice:consumerClosed`.
    peer.send.close();
    peer.recv.close();
    if (room.speaking.includes(peer.playerId)) {
      room.speaking = room.speaking.filter((id) => id !== peer.playerId);
      this.events.speaking(roomCode, room.speaking);
    }
  }

  private withPeer<T>(
    roomCode: string,
    playerId: string,
    socketId: string,
    action: (peer: Peer, room: MediaRoom) => T | Promise<T>,
  ): Promise<T> {
    if (!this.rooms.has(roomCode)) return Promise.reject(notJoined());
    return this.enqueue(roomCode, async () => {
      const room = await this.room(roomCode);
      const peer = room.peers.get(playerId);
      if (!peer || peer.socketId !== socketId) throw notJoined();
      return action(peer, room);
    });
  }

  private room(roomCode: string): Promise<MediaRoom> {
    if (!this.alive) return Promise.reject(unavailable());
    let room = this.rooms.get(roomCode);
    if (!room) {
      room = this.createRoom(roomCode);
      this.rooms.set(roomCode, room);
      room.catch(() => {
        if (this.rooms.get(roomCode) === room) this.rooms.delete(roomCode);
      });
    }
    return room;
  }

  private async createRoom(roomCode: string): Promise<MediaRoom> {
    const router = await this.worker.createRouter({
      mediaCodecs: this.options.video ? [...AUDIO_CODECS, ...VIDEO_CODECS] : AUDIO_CODECS,
    });
    const observer = await router.createAudioLevelObserver({
      maxEntries: 50,
      threshold: SPEAKING_THRESHOLD,
      interval: SPEAKING_INTERVAL_MS,
    });
    const room: MediaRoom = { router, observer, peers: new Map(), speaking: [] };
    const update = (ids: string[]) => {
      const sorted = [...ids].sort();
      if (sorted.join() === room.speaking.join()) return;
      room.speaking = sorted;
      this.events.speaking(roomCode, sorted);
    };
    observer.on('volumes', (volumes) =>
      update(volumes.map((v) => (v.producer.appData as { playerId: string }).playerId)),
    );
    observer.on('silence', () => update([]));
    return room;
  }

  private enqueue<T>(roomCode: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(roomCode) ?? Promise.resolve();
    const result = previous.then(task, task);
    const settled = result.catch(() => undefined);
    this.queues.set(roomCode, settled);
    void settled.then(() => {
      if (this.queues.get(roomCode) === settled) this.queues.delete(roomCode);
    });
    return result;
  }
}

function closeVideoProducer(peer: Peer): boolean {
  const producer = peer.producers.video;
  delete peer.producers.video;
  if (!producer || producer.closed) return false;
  // Receivers get `producerclose` → `voice:consumerClosed`.
  producer.close();
  return true;
}

async function applyTile(consumer: types.Consumer, height: number) {
  if (consumer.closed) return;
  if (height === 0) {
    if (!consumer.paused) await consumer.pause();
    return;
  }
  if (consumer.type === 'simulcast') {
    await consumer.setPreferredLayers({ spatialLayer: spatialLayerFor(height) });
  }
  if (consumer.paused) await consumer.resume();
}

function transportInfo(transport: types.WebRtcTransport): VoiceTransportOptions {
  return {
    id: transport.id,
    iceParameters: transport.iceParameters,
    iceCandidates: transport.iceCandidates,
    dtlsParameters: transport.dtlsParameters,
  };
}

function ownTransport(peer: Peer, transportId: string): types.WebRtcTransport {
  if (peer.send.id === transportId) return peer.send;
  if (peer.recv.id === transportId) return peer.recv;
  throw new AppError('NOT_FOUND', 'Transport not found');
}

function notJoined() {
  return new AppError('NOT_ALLOWED', 'Join voice chat first');
}

function unavailable() {
  return new AppError('VOICE_UNAVAILABLE', 'Voice chat is not available');
}

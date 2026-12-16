import * as mediasoup from 'mediasoup';
import type { types } from 'mediasoup';
import type { VoiceConsumerInfo, VoiceEndReason, VoiceTransportOptions } from '@townsquare/shared';
import { AppError } from '../errors.js';

const MEDIA_CODECS: NonNullable<types.RouterOptions['mediaCodecs']> = [
  { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2 },
];

/** dBvo above which a participant counts as speaking. */
const SPEAKING_THRESHOLD = -55;
const SPEAKING_INTERVAL_MS = 400;

const NO_EVENTS: VoiceMediaEvents = {
  consumer: () => {},
  consumerClosed: () => {},
  speaking: () => {},
  ended: () => {},
  unavailable: () => {},
};

export interface VoiceMediaOptions {
  listenIp: string;
  announcedAddress: string | undefined;
  port: number;
  /** Who may hear whom in a room, or `undefined` once the room is gone. */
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
  producer: types.Producer | undefined;
  rtpCapabilities: types.RtpCapabilities | undefined;
  /** By speaker ID. */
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
  /** Socket whose voice session was replaced by this join (another tab). */
  replacedSocketId: string | undefined;
}

/**
 * Selective forwarding of voice audio with mediasoup: one worker, one WebRTC server (a single
 * UDP/TCP port) and one router per room. Each participant sends at most one audio producer;
 * {@link sync} creates and closes consumers so that audio only flows where the room's voice
 * rules allow it.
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
      if (previous) this.closePeer(roomCode, room, previous);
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
      room.peers.set(playerId, {
        playerId,
        socketId,
        send,
        recv,
        producer: undefined,
        rtpCapabilities: undefined,
        consumers: new Map(),
      });
      return {
        routerRtpCapabilities: room.router.rtpCapabilities,
        sendTransport: transportInfo(send),
        recvTransport: transportInfo(recv),
        replacedSocketId:
          previous && previous.socketId !== socketId ? previous.socketId : undefined,
      };
    });
  }

  /** The client can receive audio; consumers follow with the next {@link sync}. */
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
  ): Promise<string> {
    return this.withPeer(roomCode, playerId, socketId, async (peer, room) => {
      if (peer.producer) throw new AppError('NOT_ALLOWED', 'Already sending audio');
      let producer: types.Producer;
      try {
        producer = await peer.send.produce({
          kind: 'audio',
          rtpParameters: rtpParameters as types.RtpParameters,
          paused,
          appData: { playerId },
        });
      } catch (err) {
        throw new AppError('VALIDATION_ERROR', `Cannot send audio: ${(err as Error).message}`);
      }
      peer.producer = producer;
      await room.observer.addProducer({ producerId: producer.id });
      return producer.id;
    });
  }

  /** Push-to-talk / self mute. */
  setPaused(roomCode: string, playerId: string, socketId: string, paused: boolean) {
    return this.withPeer(roomCode, playerId, socketId, async (peer) => {
      if (!peer.producer) throw new AppError('NOT_ALLOWED', 'Not sending audio');
      if (paused) await peer.producer.pause();
      else await peer.producer.resume();
    });
  }

  restartIce(roomCode: string, playerId: string, socketId: string, transportId: string) {
    return this.withPeer(roomCode, playerId, socketId, (peer) =>
      ownTransport(peer, transportId).restartIce(),
    );
  }

  /** Ends the participant's voice session (only the given socket's, if set). */
  leave(roomCode: string, playerId: string, socketId?: string): Promise<boolean> {
    if (!this.rooms.has(roomCode)) return Promise.resolve(false);
    return this.enqueue(roomCode, async () => {
      const room = await this.room(roomCode);
      const peer = room.peers.get(playerId);
      if (!peer || (socketId !== undefined && peer.socketId !== socketId)) return false;
      this.closePeer(roomCode, room, peer);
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
      for (const listener of room.peers.values()) {
        for (const speaker of room.peers.values()) {
          if (listener === speaker) continue;
          const existing = listener.consumers.get(speaker.playerId);
          const wanted =
            listener.rtpCapabilities !== undefined &&
            speaker.producer !== undefined &&
            !speaker.producer.closed &&
            access.canHear(listener.playerId, speaker.playerId);
          if (existing && (!wanted || existing.producerId !== speaker.producer?.id)) {
            existing.close();
            listener.consumers.delete(speaker.playerId);
            this.events.consumerClosed(listener.socketId, existing.id);
          }
          if (wanted && !listener.consumers.has(speaker.playerId)) {
            await this.consume(room, listener, speaker);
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
  }

  private async consume(room: MediaRoom, listener: Peer, speaker: Peer) {
    const producer = speaker.producer!;
    const rtpCapabilities = listener.rtpCapabilities!;
    if (!room.router.canConsume({ producerId: producer.id, rtpCapabilities })) return;
    const consumer = await listener.recv.consume({
      producerId: producer.id,
      rtpCapabilities,
      paused: false,
      appData: { speakerId: speaker.playerId },
    });
    listener.consumers.set(speaker.playerId, consumer);
    const forget = (notify: boolean) => {
      if (listener.consumers.get(speaker.playerId) !== consumer) return;
      listener.consumers.delete(speaker.playerId);
      if (notify) this.events.consumerClosed(listener.socketId, consumer.id);
    };
    consumer.on('producerclose', () => forget(true));
    consumer.on('transportclose', () => forget(false));
    this.events.consumer(listener.socketId, {
      id: consumer.id,
      producerId: producer.id,
      speakerId: speaker.playerId,
      kind: 'audio',
      rtpParameters: consumer.rtpParameters,
    });
  }

  private closePeer(roomCode: string, room: MediaRoom, peer: Peer) {
    room.peers.delete(peer.playerId);
    // Closing the transports closes the producer and all consumers; listeners of the
    // producer get `producerclose` → `voice:consumerClosed`.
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
    const router = await this.worker.createRouter({ mediaCodecs: MEDIA_CODECS });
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

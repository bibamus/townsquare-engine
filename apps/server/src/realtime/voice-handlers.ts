import {
  voiceConnectTransportPayloadSchema,
  voiceInviteIdPayloadSchema,
  voiceInvitePayloadSchema,
  voiceMovePayloadSchema,
  voiceJoinCallPayloadSchema,
  voiceMuteAllPayloadSchema,
  voiceProducePayloadSchema,
  voiceReadyPayloadSchema,
  voiceRespondInvitePayloadSchema,
  voiceSetMutedPayloadSchema,
  voiceSetPausedPayloadSchema,
  voiceSetVideoAllowedPayloadSchema,
  voiceSetVideoTilePayloadSchema,
  voiceSetPrivateCallsAllowedPayloadSchema,
  voiceTalkPayloadSchema,
  voiceTransportPayloadSchema,
  type Ack,
  type AckResponse,
  type ErrorBody,
  type VoiceVideoOptions,
} from '@townsquare/shared';
import { AppError } from '../errors.js';
import type { RoomManager } from '../rooms/room-manager.js';
import { iceServersFor, type TurnConfig } from '../voice/turn.js';
import type { VoiceChannels } from '../voice/voice-channels.js';
import type { VoiceMedia } from '../voice/voice-media.js';
import type { GameServer, GameSocket, Logger } from './socket-server.js';
import { parsePayload, playerChannel } from './util.js';

export interface VoiceServices {
  media: VoiceMedia;
  turn: TurnConfig;
  video?: VoiceVideoOptions | undefined;
}

interface VoiceHandlerContext {
  socket: GameSocket;
  rooms: RoomManager;
  voice: VoiceServices | undefined;
  log: Logger | undefined;
  roomCode: string;
  playerId: string;
  handle: (ack: Ack | undefined, action: () => void) => void;
  broadcastState: (roomCode: string) => void;
}

/** Room-wide events of the media server, filtered per participant. */
export function bindVoiceEvents(
  io: GameServer,
  rooms: RoomManager,
  media: VoiceMedia,
  broadcastState: (roomCode: string) => void,
): void {
  /** Last `voice:speaking` sent per room and listener (absent: nobody audible). */
  const lastSpeaking = new Map<string, Map<string, string>>();
  media.events = {
    consumer: (socketId, consumer) => io.to(socketId).emit('voice:consumer', consumer),
    consumerClosed: (socketId, consumerId) =>
      io.to(socketId).emit('voice:consumerClosed', { consumerId }),
    ended: (socketId, reason) => io.to(socketId).emit('voice:ended', { reason }),
    speaking: (roomCode, speakerIds) => {
      const voice = rooms.findVoice(roomCode);
      if (!voice) {
        lastSpeaking.delete(roomCode);
        return;
      }
      const storytellerId = voice.rules().storytellerId;
      const previous = lastSpeaking.get(roomCode);
      // Rebuilt from the current participants, so listeners who left are forgotten.
      const next = new Map<string, string>();
      for (const listenerId of rooms.getPlayerIds(roomCode)) {
        const visible = speakerIds.filter(
          (id) =>
            id === listenerId || listenerId === storytellerId || voice.canHear(listenerId, id),
        );
        const key = visible.join();
        if (key !== '') next.set(listenerId, key);
        if ((previous?.get(listenerId) ?? '') === key) continue;
        io.to(playerChannel(listenerId)).emit('voice:speaking', { playerIds: visible });
      }
      if (next.size > 0) lastSpeaking.set(roomCode, next);
      else lastSpeaking.delete(roomCode);
    },
    unavailable: () => {
      for (const code of rooms.roomCodes()) broadcastState(code);
    },
  };
}

export function registerVoiceHandlers(ctx: VoiceHandlerContext): void {
  const { socket, rooms, roomCode, playerId, handle, broadcastState } = ctx;

  const requireMedia = (): VoiceServices => {
    if (!ctx.voice?.media.available) {
      throw new AppError('VOICE_UNAVAILABLE', 'Voice chat is not available on this server');
    }
    return ctx.voice;
  };

  const respondAsync = <T>(ack: Ack<T> | undefined, action: () => Promise<T | void>): void => {
    let promise: Promise<T | void>;
    try {
      promise = action();
    } catch (err) {
      promise = Promise.reject(err as Error);
    }
    promise.then(
      (data) => {
        const response = (data === undefined ? { ok: true } : { ok: true, data }) as AckResponse<T>;
        if (typeof ack === 'function') ack(response);
      },
      (err: unknown) => {
        if (typeof ack === 'function') ack({ ok: false, error: errorBody(err, ctx.log) });
      },
    );
  };

  /** Media actions on the caller's own voice session. */
  const mediaAction = <T>(
    ack: Ack<T> | undefined,
    action: (media: VoiceMedia) => Promise<T | void>,
  ): void => {
    respondAsync(ack, async () => {
      const { media } = requireMedia();
      rooms.voiceAs(roomCode, playerId);
      return action(media);
    });
  };

  socket.on('voice:join', (ack) => {
    respondAsync(ack, async () => {
      const { media, turn } = requireMedia();
      rooms.voiceAs(roomCode, playerId);
      const joined = await media.join(roomCode, playerId, socket.id);
      const voice = rooms.findVoice(roomCode);
      if (!voice?.has(playerId)) {
        // The room closed meanwhile: drop its router too, not only this session.
        if (voice) await media.leave(roomCode, playerId, socket.id);
        else await media.closeRoom(roomCode);
        throw new AppError('PLAYER_NOT_FOUND', 'Player not found');
      }
      voice.setJoined(playerId, true);
      // A new voice session (e.g. a rejoin after an error) starts without a camera.
      voice.setCamera(playerId, false);
      broadcastState(roomCode);
      return {
        routerRtpCapabilities: joined.routerRtpCapabilities,
        iceServers: iceServersFor(turn, playerId),
        sendTransport: joined.sendTransport,
        recvTransport: joined.recvTransport,
        video: media.videoAvailable && ctx.voice?.video ? { ...ctx.voice.video } : null,
      };
    });
  });

  socket.on('voice:ready', (payload, ack) => {
    mediaAction(ack, async (media) => {
      const { rtpCapabilities } = parsePayload(voiceReadyPayloadSchema, payload);
      await media.ready(roomCode, playerId, socket.id, rtpCapabilities);
      void media.sync(roomCode).catch((err: unknown) => ctx.log?.error(err, 'Voice sync failed'));
    });
  });

  socket.on('voice:connectTransport', (payload, ack) => {
    mediaAction(ack, async (media) => {
      const { transportId, dtlsParameters } = parsePayload(
        voiceConnectTransportPayloadSchema,
        payload,
      );
      await media.connectTransport(roomCode, playerId, socket.id, transportId, dtlsParameters);
    });
  });

  socket.on('voice:produce', (payload, ack) => {
    mediaAction(ack, async (media) => {
      const {
        rtpParameters,
        paused,
        kind = 'audio',
      } = parsePayload(voiceProducePayloadSchema, payload);
      if (kind === 'video' && !rooms.voiceAs(roomCode, playerId).voice.isVideoAllowed()) {
        throw new AppError('NOT_ALLOWED', 'The storyteller has turned off video');
      }
      const id = await media.produce(roomCode, playerId, socket.id, rtpParameters, !!paused, kind);
      if (kind === 'video') {
        const voice = rooms.findVoice(roomCode);
        // The storyteller may have forbidden video while the producer was being created.
        if (!voice?.isVideoAllowed()) {
          await media.stopVideo(roomCode, playerId, socket.id);
          throw new AppError('NOT_ALLOWED', 'The storyteller has turned off video');
        }
        voice.setCamera(playerId, true);
        broadcastState(roomCode);
      } else {
        void media.sync(roomCode).catch((err: unknown) => ctx.log?.error(err, 'Voice sync failed'));
      }
      return { id };
    });
  });

  socket.on('voice:setPaused', (payload, ack) => {
    mediaAction(ack, async (media) => {
      const { paused, kind } = parsePayload(voiceSetPausedPayloadSchema, payload);
      await media.setPaused(roomCode, playerId, socket.id, paused, kind);
    });
  });

  socket.on('voice:stopVideo', (ack) => {
    mediaAction(ack, async (media) => {
      await media.stopVideo(roomCode, playerId, socket.id);
      const voice = rooms.findVoice(roomCode);
      if (voice?.isJoined(playerId)) {
        voice.setCamera(playerId, false);
        broadcastState(roomCode);
      }
    });
  });

  socket.on('voice:setVideoTile', (payload, ack) => {
    mediaAction(ack, async (media) => {
      const { consumerId, height } = parsePayload(voiceSetVideoTilePayloadSchema, payload);
      await media.setVideoTile(roomCode, playerId, socket.id, consumerId, height);
    });
  });

  socket.on('voice:restartIce', (payload, ack) => {
    mediaAction(ack, async (media) => {
      const { transportId } = parsePayload(voiceTransportPayloadSchema, payload);
      return { iceParameters: await media.restartIce(roomCode, playerId, socket.id, transportId) };
    });
  });

  socket.on('voice:leave', (ack) => {
    respondAsync(ack, async () => {
      rooms.voiceAs(roomCode, playerId);
      if (await ctx.voice?.media.leave(roomCode, playerId, socket.id)) {
        rooms.findVoice(roomCode)?.setJoined(playerId, false);
        broadcastState(roomCode);
      }
    });
  });

  /** Channel change open to players; the channel rules check what the actor may do. */
  const channelAction = (
    ack: Ack | undefined,
    action: (voice: VoiceChannels, isStoryteller: boolean) => void,
  ) => {
    handle(ack, () => {
      const { voice, isStoryteller } = rooms.voiceAs(roomCode, playerId);
      action(voice, isStoryteller);
      broadcastState(roomCode);
    });
  };
  /** Storyteller-only channel change. */
  const storytellerAction = (ack: Ack | undefined, action: (voice: VoiceChannels) => void) => {
    handle(ack, () => {
      action(rooms.voiceFor(roomCode, playerId));
      broadcastState(roomCode);
    });
  };

  socket.on('voice:invite', (payload, ack) => {
    channelAction(ack, (voice) =>
      voice.invite(playerId, parsePayload(voiceInvitePayloadSchema, payload).playerIds),
    );
  });
  socket.on('voice:respondInvite', (payload, ack) => {
    channelAction(ack, (voice) => {
      const { inviteId, accept } = parsePayload(voiceRespondInvitePayloadSchema, payload);
      voice.respondToInvite(playerId, inviteId, accept);
    });
  });
  socket.on('voice:cancelInvite', (payload, ack) => {
    channelAction(ack, (voice) =>
      voice.cancelInvite(playerId, parsePayload(voiceInviteIdPayloadSchema, payload).inviteId),
    );
  });
  socket.on('voice:returnToSquare', (ack) => {
    channelAction(ack, (voice) => voice.returnToSquare(playerId));
  });

  socket.on('voice:joinCall', (payload, ack) => {
    storytellerAction(ack, (voice) =>
      voice.joinCall(parsePayload(voiceJoinCallPayloadSchema, payload).channelId),
    );
  });
  socket.on('voice:talk', (payload, ack) => {
    storytellerAction(ack, (voice) =>
      voice.talk(parsePayload(voiceTalkPayloadSchema, payload).playerIds),
    );
  });
  socket.on('voice:move', (payload, ack) => {
    storytellerAction(ack, (voice) => {
      const { playerId: targetId, channelId } = parsePayload(voiceMovePayloadSchema, payload);
      voice.move(targetId, channelId);
    });
  });
  socket.on('voice:setMuted', (payload, ack) => {
    storytellerAction(ack, (voice) => {
      const { playerId: targetId, muted } = parsePayload(voiceSetMutedPayloadSchema, payload);
      voice.setMuted(targetId, muted);
    });
  });
  socket.on('voice:muteAll', (payload, ack) => {
    storytellerAction(ack, (voice) =>
      voice.muteAll(parsePayload(voiceMuteAllPayloadSchema, payload).muted),
    );
  });
  socket.on('voice:returnAll', (ack) => {
    storytellerAction(ack, (voice) => voice.returnAll());
  });
  socket.on('voice:setPrivateCallsAllowed', (payload, ack) => {
    storytellerAction(ack, (voice) => {
      const { allowed } = parsePayload(voiceSetPrivateCallsAllowedPayloadSchema, payload);
      voice.setPrivateCallsAllowed(allowed);
    });
  });
  socket.on('voice:setVideoAllowed', (payload, ack) => {
    storytellerAction(ack, (voice) => {
      const { allowed } = parsePayload(voiceSetVideoAllowedPayloadSchema, payload);
      voice.setVideoAllowed(allowed);
      if (!allowed) {
        void ctx.voice?.media
          .stopAllVideo(roomCode)
          .catch((err: unknown) => ctx.log?.error(err, 'Stopping video failed'));
      }
    });
  });
}

/** Ends the socket's voice session when it disconnects. */
export function leaveVoiceOnDisconnect(
  rooms: RoomManager,
  voice: VoiceServices | undefined,
  roomCode: string,
  playerId: string,
  socketId: string,
  broadcastState: (roomCode: string) => void,
  log: Logger | undefined,
): void {
  if (!voice) return;
  voice.media.leave(roomCode, playerId, socketId).then(
    (left) => {
      const channels = rooms.findVoice(roomCode);
      if (!left || !channels) return;
      channels.setJoined(playerId, false);
      broadcastState(roomCode);
    },
    (err: unknown) => log?.error(err, 'Leaving voice failed'),
  );
}

function errorBody(err: unknown, log: Logger | undefined): ErrorBody {
  if (err instanceof AppError) return err.toBody();
  log?.error(err, 'Unhandled error in voice handler');
  return { code: 'INTERNAL_ERROR', message: 'Unexpected error' };
}

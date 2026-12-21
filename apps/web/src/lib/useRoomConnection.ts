import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  INVALID_SESSION_ERROR,
  MAX_CHAT_MESSAGES,
  type AckResponse,
  type Alignment,
  type AssignRolePayload,
  type ChatMessage,
  type ClientToServerEvents,
  type ExportScriptPayload,
  type RoomState,
  type SendInfoPayload,
  type ServerToClientEvents,
  type SetStatusPayload,
  type SessionEndReason,
  type SessionInfo,
} from '@townsquare/shared';

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'ended';
export type EndReason = SessionEndReason | 'invalid_session';

export interface RoomConnection {
  status: ConnectionStatus;
  state: RoomState | undefined;
  endReason: EndReason | undefined;
  leave: () => Promise<AckResponse>;
  kick: (playerId: string) => Promise<AckResponse>;
  setup: SetupActions;
  grimoire: GrimoireActions;
  notes: NoteActions;
  game: GameActions;
  /** Town chat and the whispers this participant may read, oldest first. */
  chat: ChatMessage[];
  /** Town chat, or a whisper when `recipientId` is given. */
  sendChat: SendChat;
  /** Voice channel actions (who talks to whom). */
  voice: VoiceActions;
  /** Media signalling for the voice client. */
  signal: VoiceSignal;
}

export interface VoiceActions {
  invite: (playerIds: string[]) => Promise<AckResponse>;
  respondInvite: (inviteId: string, accept: boolean) => Promise<AckResponse>;
  cancelInvite: (inviteId: string) => Promise<AckResponse>;
  returnToSquare: () => Promise<AckResponse>;
  joinCall: (channelId: string) => Promise<AckResponse>;
  talk: (playerIds: string[]) => Promise<AckResponse>;
  move: (playerId: string, channelId: string) => Promise<AckResponse>;
  setMuted: (playerId: string, muted: boolean) => Promise<AckResponse>;
  muteAll: (muted: boolean) => Promise<AckResponse>;
  returnAll: () => Promise<AckResponse>;
  setPrivateCallsAllowed: (allowed: boolean) => Promise<AckResponse>;
  setVideoAllowed: (allowed: boolean) => Promise<AckResponse>;
}

export type VoiceServerEvent =
  'voice:consumer' | 'voice:consumerClosed' | 'voice:speaking' | 'voice:ended';
export type VoiceEventPayload<E extends VoiceServerEvent> = Parameters<ServerToClientEvents[E]>[0];

export interface VoiceSignal {
  request: <T = undefined>(
    event: keyof ClientToServerEvents,
    payload?: unknown,
  ) => Promise<AckResponse<T>>;
  subscribe: <E extends VoiceServerEvent>(
    event: E,
    handler: (payload: VoiceEventPayload<E>) => void,
  ) => () => void;
}

const VOICE_EVENTS: VoiceServerEvent[] = [
  'voice:consumer',
  'voice:consumerClosed',
  'voice:speaking',
  'voice:ended',
];

export type SendChat = (text: string, recipientId?: string) => Promise<AckResponse>;

/** Storyteller-only setup actions. */
export interface SetupActions {
  loadScript: (script: unknown) => Promise<AckResponse>;
  loadEdition: (editionId: string) => Promise<AckResponse>;
  setRoomLibrary: (library: unknown) => Promise<AckResponse>;
  reorderSeats: (seatIds: string[]) => Promise<AckResponse>;
  assignRole: (seatId: string, roleId: AssignRolePayload['roleId']) => Promise<AckResponse>;
  /** The characters in the bag (IDs, duplicates allowed). */
  setBag: (roleIds: string[]) => Promise<AckResponse>;
  /** Random bag that matches the setup table. */
  fillBag: () => Promise<AckResponse>;
  /** Hand the bag out to the players at random. */
  dealBag: () => Promise<AckResponse>;
  setTokens: (roleIds: string[]) => Promise<AckResponse>;
  exportScript: (options?: ExportScriptPayload) => Promise<AckResponse<unknown[]>>;
}

/** Storyteller-only grimoire actions. */
export interface GrimoireActions {
  setAlive: (seatId: string, alive: boolean) => Promise<AckResponse>;
  setStatus: (seatId: string, status: Omit<SetStatusPayload, 'seatId'>) => Promise<AckResponse>;
  setAlignment: (seatId: string, alignment: Alignment | null) => Promise<AckResponse>;
  addReminder: (seatId: string, roleId: string | null, text: string) => Promise<AckResponse>;
  removeReminder: (seatId: string, reminderId: string) => Promise<AckResponse>;
  setGhostVote: (seatId: string, used: boolean) => Promise<AckResponse>;
  restoreGhostVotes: () => Promise<AckResponse>;
  /** At night: the seat dies when the day begins. */
  setPendingDeath: (seatId: string, pending: boolean) => Promise<AckResponse>;
}

/** A player's private notes about seats. */
export interface NoteActions {
  setRole: (seatId: string, roleId: string | null) => Promise<AckResponse>;
  addReminder: (seatId: string, roleId: string | null, text: string) => Promise<AckResponse>;
  removeReminder: (seatId: string, reminderId: string) => Promise<AckResponse>;
}

/** Game flow actions; nominating and raising hands are open to players. */
export interface GameActions {
  start: () => Promise<AckResponse>;
  advance: () => Promise<AckResponse>;
  end: (winner: Alignment | null) => Promise<AckResponse>;
  reset: () => Promise<AckResponse>;
  sendInfo: (payload: SendInfoPayload) => Promise<AckResponse>;
  distributeRoles: () => Promise<AckResponse>;
  nominate: (nomineeSeatId: string, nominatorSeatId?: string) => Promise<AckResponse>;
  cancelNomination: (nominationId: string) => Promise<AckResponse>;
  startVote: (
    nominationId: string,
    options: { hidden?: boolean; secondsPerSeat?: number },
  ) => Promise<AckResponse>;
  setMultiplier: (nominationId: string, seatId: string, multiplier: number) => Promise<AckResponse>;
  setHand: (raised: boolean, seatId?: string) => Promise<AckResponse>;
  execute: (seatId: string | null) => Promise<AckResponse>;
  /** Ask to speak (players), or lower someone's hand (storyteller: pass `playerId`). */
  setSpeakHand: (raised: boolean, playerId?: string) => Promise<AckResponse>;
  clearSpeakQueue: () => Promise<AckResponse>;
}

const notConnected: Extract<AckResponse, { ok: false }> = {
  ok: false,
  error: { code: 'INTERNAL_ERROR', message: 'Not connected' },
};

export function useRoomConnection(
  session: SessionInfo,
  onEnded?: (reason: EndReason) => void,
): RoomConnection {
  // State is not reset when the session changes; callers should remount (key) per session.
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [state, setState] = useState<RoomState>();
  const [endReason, setEndReason] = useState<EndReason>();
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const socketRef = useRef<ClientSocket | null>(null);
  const voiceListeners = useRef(new Map<VoiceServerEvent, Set<(payload: unknown) => void>>());
  const onEndedRef = useRef(onEnded);
  useEffect(() => {
    onEndedRef.current = onEnded;
  });

  useEffect(() => {
    const socket: ClientSocket = io({ auth: { sessionToken: session.sessionToken } });
    socketRef.current = socket;

    const end = (reason: EndReason) => {
      setStatus('ended');
      setEndReason(reason);
      socket.disconnect();
      onEndedRef.current?.(reason);
    };

    socket.on('connect', () => setStatus('connected'));
    socket.on('room:state', setState);
    // The history is resent on every (re)connect and replaces what we had.
    socket.on('chat:history', setChat);
    socket.on('chat:message', (message) =>
      setChat((prev) =>
        prev.some((m) => m.id === message.id) ? prev : [...prev, message].slice(-MAX_CHAT_MESSAGES),
      ),
    );
    socket.on('session:ended', ({ reason }) => end(reason));
    for (const event of VOICE_EVENTS) {
      (socket.on as (e: string, fn: (payload: unknown) => void) => void)(event, (payload) => {
        for (const handler of voiceListeners.current.get(event) ?? []) handler(payload);
      });
    }
    socket.on('connect_error', (err) => {
      if (err.message === INVALID_SESSION_ERROR) end('invalid_session');
      else setStatus('reconnecting');
    });
    socket.on('disconnect', (reason) => {
      // Client-initiated disconnects happen on unmount or after the session ended.
      if (reason !== 'io client disconnect') setStatus('reconnecting');
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [session.sessionToken]);

  const leave = useCallback(
    () =>
      new Promise<AckResponse>((resolve) => {
        const socket = socketRef.current;
        if (!socket?.connected) return resolve(notConnected);
        socket.emit('room:leave', resolve);
      }),
    [],
  );

  const kick = useCallback(
    (playerId: string) =>
      new Promise<AckResponse>((resolve) => {
        const socket = socketRef.current;
        if (!socket?.connected) return resolve(notConnected);
        socket.emit('room:kick', { playerId }, resolve);
      }),
    [],
  );

  const emit = useCallback(
    <T = undefined>(event: keyof ClientToServerEvents, ...args: unknown[]) =>
      new Promise<AckResponse<T>>((resolve) => {
        const socket = socketRef.current;
        if (!socket?.connected) return resolve(notConnected);
        (socket.emit as (event: string, ...rest: unknown[]) => void)(event, ...args, resolve);
      }),
    [],
  );

  const setup = useMemo<SetupActions>(() => {
    return {
      loadScript: (script) => emit('setup:loadScript', { script }),
      loadEdition: (editionId) => emit('setup:loadEdition', { editionId }),
      setRoomLibrary: (library) => emit('setup:setRoomLibrary', { library }),
      reorderSeats: (seatIds) => emit('setup:reorderSeats', { seatIds }),
      assignRole: (seatId, roleId) => emit('setup:assignRole', { seatId, roleId }),
      setBag: (roleIds) => emit('setup:setBag', { roleIds }),
      fillBag: () => emit('setup:fillBag'),
      dealBag: () => emit('setup:dealBag'),
      setTokens: (roleIds) => emit('setup:setTokens', { roleIds }),
      exportScript: (options = {}) => emit<unknown[]>('setup:exportScript', options),
    };
  }, [emit]);

  const grimoire = useMemo<GrimoireActions>(
    () => ({
      setAlive: (seatId, alive) => emit('grimoire:setAlive', { seatId, alive }),
      setStatus: (seatId, status) => emit('grimoire:setStatus', { seatId, ...status }),
      setAlignment: (seatId, alignment) => emit('grimoire:setAlignment', { seatId, alignment }),
      addReminder: (seatId, roleId, text) => emit('grimoire:addReminder', { seatId, roleId, text }),
      removeReminder: (seatId, reminderId) =>
        emit('grimoire:removeReminder', { seatId, reminderId }),
      setGhostVote: (seatId, used) => emit('grimoire:setGhostVote', { seatId, used }),
      restoreGhostVotes: () => emit('grimoire:restoreGhostVotes'),
      setPendingDeath: (seatId, pending) => emit('grimoire:setPendingDeath', { seatId, pending }),
    }),
    [emit],
  );

  const notes = useMemo<NoteActions>(
    () => ({
      setRole: (seatId, roleId) => emit('notes:setRole', { seatId, roleId }),
      addReminder: (seatId, roleId, text) => emit('notes:addReminder', { seatId, roleId, text }),
      removeReminder: (seatId, reminderId) => emit('notes:removeReminder', { seatId, reminderId }),
    }),
    [emit],
  );

  const game = useMemo<GameActions>(
    () => ({
      start: () => emit('game:start'),
      advance: () => emit('game:advance'),
      end: (winner) => emit('game:end', { winner }),
      reset: () => emit('game:reset'),
      sendInfo: (payload) => emit('info:send', payload),
      distributeRoles: () => emit('info:distributeRoles'),
      nominate: (nomineeSeatId, nominatorSeatId) =>
        emit('nomination:create', { nomineeSeatId, nominatorSeatId }),
      cancelNomination: (nominationId) => emit('nomination:cancel', { nominationId }),
      startVote: (nominationId, options) => emit('vote:start', { nominationId, ...options }),
      setMultiplier: (nominationId, seatId, multiplier) =>
        emit('vote:setMultiplier', { nominationId, seatId, multiplier }),
      setHand: (raised, seatId) => emit('vote:setHand', { raised, seatId }),
      execute: (seatId) => emit('day:execute', { seatId }),
      setSpeakHand: (raised, playerId) => emit('speak:setHand', { raised, playerId }),
      clearSpeakQueue: () => emit('speak:clear'),
    }),
    [emit],
  );

  const sendChat = useCallback<SendChat>(
    (text, recipientId) =>
      emit('chat:send', recipientId === undefined ? { text } : { text, recipientId }),
    [emit],
  );

  const voice = useMemo<VoiceActions>(
    () => ({
      invite: (playerIds) => emit('voice:invite', { playerIds }),
      respondInvite: (inviteId, accept) => emit('voice:respondInvite', { inviteId, accept }),
      cancelInvite: (inviteId) => emit('voice:cancelInvite', { inviteId }),
      returnToSquare: () => emit('voice:returnToSquare'),
      joinCall: (channelId) => emit('voice:joinCall', { channelId }),
      talk: (playerIds) => emit('voice:talk', { playerIds }),
      move: (playerId, channelId) => emit('voice:move', { playerId, channelId }),
      setMuted: (playerId, muted) => emit('voice:setMuted', { playerId, muted }),
      muteAll: (muted) => emit('voice:muteAll', { muted }),
      returnAll: () => emit('voice:returnAll'),
      setPrivateCallsAllowed: (allowed) => emit('voice:setPrivateCallsAllowed', { allowed }),
      setVideoAllowed: (allowed) => emit('voice:setVideoAllowed', { allowed }),
    }),
    [emit],
  );

  const signal = useMemo<VoiceSignal>(
    () => ({
      request: <T = undefined>(event: keyof ClientToServerEvents, payload?: unknown) =>
        payload === undefined ? emit<T>(event) : emit<T>(event, payload),
      subscribe: (event, handler) => {
        const listeners = voiceListeners.current;
        const set = listeners.get(event) ?? new Set();
        listeners.set(event, set);
        const fn = handler as (payload: unknown) => void;
        set.add(fn);
        return () => set.delete(fn);
      },
    }),
    [emit],
  );

  return {
    status,
    state,
    endReason,
    leave,
    kick,
    setup,
    grimoire,
    notes,
    game,
    chat,
    sendChat,
    voice,
    signal,
  };
}

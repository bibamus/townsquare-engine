import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  INVALID_SESSION_ERROR,
  type AckResponse,
  type Alignment,
  type AssignRolePayload,
  type ClientToServerEvents,
  type ExportScriptPayload,
  type RoomState,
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
}

/** Storyteller-only setup actions. */
export interface SetupActions {
  loadScript: (script: unknown) => Promise<AckResponse>;
  loadEdition: (editionId: string) => Promise<AckResponse>;
  setRoomLibrary: (library: unknown) => Promise<AckResponse>;
  reorderSeats: (seatIds: string[]) => Promise<AckResponse>;
  assignRole: (seatId: string, roleId: AssignRolePayload['roleId']) => Promise<AckResponse>;
  randomize: () => Promise<AckResponse>;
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
  const socketRef = useRef<ClientSocket | null>(null);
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
    socket.on('session:ended', ({ reason }) => end(reason));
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
      randomize: () => emit('setup:randomize'),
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
    }),
    [emit],
  );

  return { status, state, endReason, leave, kick, setup, grimoire };
}

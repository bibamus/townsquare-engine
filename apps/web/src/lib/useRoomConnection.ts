import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  INVALID_SESSION_ERROR,
  type AckResponse,
  type ClientToServerEvents,
  type RoomState,
  type ServerToClientEvents,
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
}

const notConnected: AckResponse = {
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

  return { status, state, endReason, leave, kick };
}

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  PLAYER_NAME_MAX_LENGTH,
  playerNameSchema,
  roomCodeSchema,
  type RoomSummary,
  type SessionInfo,
} from '@townsquare/shared';
import { PageShell } from '../components/PageShell.js';
import { Button, Card, ErrorMessage, TextField } from '../components/ui.js';
import { ApiError, api } from '../lib/api.js';
import { navigate, roomPath } from '../lib/router.js';
import {
  clearSession,
  loadLastName,
  loadSession,
  saveLastName,
  saveSession,
} from '../lib/session.js';
import { useRoomConnection, type EndReason } from '../lib/useRoomConnection.js';
import { useVoice } from '../lib/voice/useVoice.js';
import { GameTable } from './GameTable.js';

const END_MESSAGES: Record<EndReason, string> = {
  left: 'You left the room.',
  kicked: 'You were removed from the room by the storyteller.',
  room_closed: 'The storyteller closed the room.',
  expired: 'The room was closed after a period of inactivity.',
  replaced: 'This room was opened in another tab or window.',
  invalid_session: 'Your session is no longer valid. The room may have been closed.',
};

export function RoomPage({ rawCode }: { rawCode: string }) {
  const parsed = roomCodeSchema.safeParse(rawCode);
  const code = parsed.success ? parsed.data : undefined;

  useEffect(() => {
    // Canonicalise the URL (e.g. lower-case codes from manual input).
    if (code && code !== rawCode) navigate(roomPath(code), { replace: true });
  }, [code, rawCode]);

  if (!code) {
    return (
      <PageShell>
        <NotFound message="This is not a valid room code." />
      </PageShell>
    );
  }
  return <Room key={code} code={code} />;
}

function Room({ code }: { code: string }) {
  const [session, setSession] = useState(() => loadSession(code));
  const [endReason, setEndReason] = useState<EndReason>();

  if (endReason) {
    return (
      <PageShell>
        <Card title="Session ended">
          <p className="mb-4 text-slate-300">{END_MESSAGES[endReason]}</p>
          <div className="flex gap-2">
            <Button onClick={() => navigate('/')}>Back to home</Button>
            {endReason !== 'room_closed' && endReason !== 'expired' && (
              <Button variant="secondary" onClick={() => setEndReason(undefined)}>
                {endReason === 'replaced' ? 'Use this tab' : 'Join again'}
              </Button>
            )}
          </div>
        </Card>
      </PageShell>
    );
  }

  if (!session) {
    return (
      <PageShell>
        <JoinForm code={code} onJoined={setSession} />
      </PageShell>
    );
  }

  return (
    <ConnectedRoom
      key={session.sessionToken}
      session={session}
      onEnded={(reason) => {
        // The other tab still uses the session; "Join again" takes it back.
        if (reason !== 'replaced') {
          clearSession(code);
          setSession(undefined);
        }
        setEndReason(reason);
      }}
    />
  );
}

function ConnectedRoom({
  session,
  onEnded,
}: {
  session: SessionInfo;
  onEnded: (reason: EndReason) => void;
}) {
  const connection = useRoomConnection(session, onEnded);
  const [actionError, setActionError] = useState<string>();
  const voice = useVoice(
    connection.status,
    connection.signal,
    connection.state?.voice.available ?? false,
    {
      available: connection.state?.voice.videoAvailable ?? false,
      allowed: connection.state?.voice.videoAllowed ?? false,
    },
  );

  const run = useCallback(
    async (action: () => Promise<{ ok: boolean; error?: { message: string } }>) => {
      const res = await action();
      setActionError(res.ok ? undefined : res.error?.message);
    },
    [],
  );

  const { state } = connection;
  if (!state) {
    return (
      <PageShell>
        <p role="status" className="text-slate-400">
          {connection.status === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}
        </p>
      </PageShell>
    );
  }

  return (
    <GameTable
      state={state}
      selfId={session.playerId}
      status={connection.status}
      shareUrl={`${window.location.origin}${roomPath(session.roomCode)}`}
      connection={connection}
      voice={voice}
      actionError={actionError}
      onDismissError={() => setActionError(undefined)}
      onResult={(res) => setActionError(res.ok ? undefined : res.error.message)}
      onLeave={() => void run(connection.leave)}
      onKick={(playerId) => void run(() => connection.kick(playerId))}
    />
  );
}

function JoinForm({ code, onJoined }: { code: string; onJoined: (s: SessionInfo) => void }) {
  const [summary, setSummary] = useState<RoomSummary | 'not_found' | 'error'>();
  const [name, setName] = useState(loadLastName);
  const [error, setError] = useState<string>();
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getRoom(code).then(
      (s) => !cancelled && setSummary(s),
      (err: unknown) =>
        !cancelled &&
        setSummary(
          err instanceof ApiError && err.code === 'ROOM_NOT_FOUND' ? 'not_found' : 'error',
        ),
    );
    return () => {
      cancelled = true;
    };
  }, [code]);

  if (summary === undefined) return <p className="text-slate-400">Loading room…</p>;
  if (summary === 'not_found') return <NotFound message={`Room ${code} does not exist.`} />;
  if (summary === 'error') return <NotFound message="Could not reach the server." />;

  const full = summary.playerCount >= summary.maxPlayers;

  const join = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = playerNameSchema.safeParse(name);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message);
    setJoining(true);
    setError(undefined);
    try {
      const session = await api.joinRoom(code, parsed.data);
      saveLastName(parsed.data);
      saveSession(session);
      onJoined(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join room');
      setJoining(false);
    }
  };

  return (
    <Card title={`Join room ${code}`}>
      <p className="mb-4 text-sm text-slate-400">
        {summary.playerCount} / {summary.maxPlayers} players
      </p>
      <form className="flex flex-col gap-4" onSubmit={join}>
        <TextField
          label="Your name"
          value={name}
          onChange={setName}
          maxLength={PLAYER_NAME_MAX_LENGTH}
          autoFocus
        />
        <ErrorMessage>{full ? 'This room is full.' : error}</ErrorMessage>
        <Button type="submit" disabled={joining || full}>
          {joining ? 'Joining…' : 'Join'}
        </Button>
      </form>
    </Card>
  );
}

function NotFound({ message }: { message: string }) {
  return (
    <Card title="Room not available">
      <p className="mb-4 text-slate-300">{message}</p>
      <Button onClick={() => navigate('/')}>Back to home</Button>
    </Card>
  );
}

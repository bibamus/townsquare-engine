import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  PLAYER_NAME_MAX_LENGTH,
  playerNameSchema,
  roomCodeSchema,
  type RoomState,
  type RoomSummary,
  type SessionInfo,
} from '@townsquare/shared';
import { ChatPanel } from '../components/ChatPanel.js';
import { DayPanel } from '../components/DayPanel.js';
import { GamePanel, NightOrderPanel } from '../components/GamePanel.js';
import { InfoComposer, InfoInbox } from '../components/InfoPanel.js';
import { LobbyView } from '../components/LobbyView.js';
import { MyCharacter, RoleLine, ScriptSheet } from '../components/ScriptSheet.js';
import { SeatEditor } from '../components/SeatEditor.js';
import { SetupPanel, type SetupResult } from '../components/SetupPanel.js';
import { TownSquare } from '../components/TownSquare.js';
import { Button, Card, ErrorMessage, TextField } from '../components/ui.js';
import { VoicePanel } from '../components/VoicePanel.js';
import { ApiError, api } from '../lib/api.js';
import { navigate, roomPath } from '../lib/router.js';
import {
  clearSession,
  loadLastName,
  loadSession,
  saveLastName,
  saveSession,
} from '../lib/session.js';
import {
  useRoomConnection,
  type EndReason,
  type RoomConnection,
} from '../lib/useRoomConnection.js';
import { useVoice, type VoiceController } from '../lib/voice/useVoice.js';

const END_MESSAGES: Record<EndReason, string> = {
  left: 'You left the room.',
  kicked: 'You were removed from the room by the storyteller.',
  room_closed: 'The storyteller closed the room.',
  expired: 'The room was closed after a period of inactivity.',
  invalid_session: 'Your session is no longer valid. The room may have been closed.',
};

export function RoomPage({ rawCode }: { rawCode: string }) {
  const parsed = roomCodeSchema.safeParse(rawCode);
  const code = parsed.success ? parsed.data : undefined;

  useEffect(() => {
    // Canonicalise the URL (e.g. lower-case codes from manual input).
    if (code && code !== rawCode) navigate(roomPath(code), { replace: true });
  }, [code, rawCode]);

  if (!code) return <NotFound message="This is not a valid room code." />;
  return <Room key={code} code={code} />;
}

function Room({ code }: { code: string }) {
  const [session, setSession] = useState(() => loadSession(code));
  const [endReason, setEndReason] = useState<EndReason>();

  if (endReason) {
    return (
      <Card title="Session ended">
        <p className="mb-4 text-slate-300">{END_MESSAGES[endReason]}</p>
        <div className="flex gap-2">
          <Button onClick={() => navigate('/')}>Back to home</Button>
          {endReason !== 'room_closed' && endReason !== 'expired' && (
            <Button variant="secondary" onClick={() => setEndReason(undefined)}>
              Join again
            </Button>
          )}
        </div>
      </Card>
    );
  }

  if (!session) return <JoinForm code={code} onJoined={setSession} />;

  return (
    <ConnectedRoom
      key={session.sessionToken}
      session={session}
      onEnded={(reason) => {
        clearSession(code);
        setSession(undefined);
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
    session.roomCode,
    connection.status,
    connection.signal,
    connection.state?.voice.available ?? false,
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
      <p role="status" className="text-slate-400">
        {connection.status === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}
      </p>
    );
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="mx-auto w-full max-w-3xl">
        <LobbyView
          state={state}
          selfId={session.playerId}
          status={connection.status}
          shareUrl={`${window.location.origin}${roomPath(session.roomCode)}`}
          onLeave={() => void run(connection.leave)}
          onKick={(playerId) => void run(() => connection.kick(playerId))}
        />
      </div>
      <ErrorMessage>{actionError}</ErrorMessage>
      {state.setup.seats.length === 0 && (
        <div className="mx-auto w-full max-w-3xl">
          <VoicePanel
            state={state}
            selfId={session.playerId}
            controller={voice}
            actions={connection.voice}
          />
        </div>
      )}
      <RoomSetup
        state={state}
        selfId={session.playerId}
        connection={connection}
        voice={voice}
        onResult={(res) => setActionError(res.ok ? undefined : res.error.message)}
      />
    </div>
  );
}

function RoomSetup({
  state,
  selfId,
  connection,
  voice,
  onResult,
}: {
  state: RoomState;
  selfId: string;
  connection: RoomConnection;
  voice: VoiceController;
  onResult: (res: SetupResult) => void;
}) {
  const { setup } = state;
  const isStoryteller = state.storytellerId === selfId;
  const ownSeat = setup.seats.find((s) => s.playerId === selfId);
  const ownRole = setup.script?.roles.find((r) => r.id === ownSeat?.roleId);
  const [selectedSeatId, setSelectedSeatId] = useState<string>();
  const selected = setup.seats.some((s) => s.id === selectedSeatId) ? selectedSeatId : undefined;

  return (
    <>
      {setup.seats.length > 0 && (
        <div className="grid w-full items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <TownSquare
            state={state}
            selfId={selfId}
            selectedSeatId={selected}
            speakingIds={voice.state.speaking}
            onSelectSeat={
              isStoryteller
                ? (id) => setSelectedSeatId((current) => (current === id ? undefined : id))
                : undefined
            }
          />
          <div className="flex flex-col gap-4">
            {isStoryteller && (
              <GamePanel
                state={state}
                actions={{
                  game: connection.game,
                  restoreGhostVotes: connection.grimoire.restoreGhostVotes,
                }}
                onResult={onResult}
              />
            )}
            {isStoryteller && <NightOrderPanel state={state} />}
            <DayPanel state={state} selfId={selfId} actions={connection.game} onResult={onResult} />
            <VoicePanel
              state={state}
              selfId={selfId}
              controller={voice}
              actions={connection.voice}
            />
            <ChatPanel
              state={state}
              selfId={selfId}
              messages={connection.chat}
              send={connection.sendChat}
            />
            {isStoryteller ? (
              selected ? (
                <SeatEditor
                  state={state}
                  seatId={selected}
                  actions={{
                    grimoire: connection.grimoire,
                    assignRole: connection.setup.assignRole,
                  }}
                  onResult={onResult}
                />
              ) : (
                <p className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-400">
                  Select a seat in the town square to edit its grimoire.
                </p>
              )
            ) : (
              setup.script && (
                <MyCharacter
                  role={ownRole}
                  alignment={ownSeat?.alignment}
                  alive={ownSeat?.alive ?? true}
                />
              )
            )}
            {isStoryteller ? (
              <InfoComposer state={state} sendInfo={connection.game.sendInfo} onResult={onResult} />
            ) : (
              <InfoInbox state={state} />
            )}
            {setup.tokens.length > 0 && (
              <section
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"
                aria-label="In play"
              >
                <h2 className="mb-2 text-sm uppercase tracking-widest text-slate-400">In play</h2>
                <ul>
                  {setup.tokens.map((t) => (
                    <RoleLine key={t.id} role={t} />
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
      )}
      {isStoryteller && state.game.phase === 'setup' && (
        <SetupPanel state={state} actions={connection.setup} onResult={onResult} />
      )}
      {setup.script ? (
        <ScriptSheet script={setup.script} />
      ) : (
        !isStoryteller && (
          <p className="text-center text-sm text-slate-400">
            Waiting for the storyteller to choose a script…
          </p>
        )
      )}
    </>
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

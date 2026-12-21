import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { Hand } from 'lucide-react';
import { SQUARE_CHANNEL_ID, type RoomState, type SeatView } from '@townsquare/shared';
import { ActionMenu } from '../components/ActionMenu.js';
import { ChatPanel, chatCounts } from '../components/ChatPanel.js';
import { DayPanel } from '../components/DayPanel.js';
import { GamePanel, NightOrderPanel } from '../components/GamePanel.js';
import {
  CameraIcon,
  HeadphonesIcon,
  MicIcon,
  ScriptIcon,
  SettingsIcon,
  SetupIcon,
  UsersIcon,
} from '../components/icons.js';
import { InfoComposer, InfoInbox } from '../components/InfoPanel.js';
import { LobbyView } from '../components/LobbyView.js';
import { MyCharacter, RoleLine, ScriptSheet } from '../components/ScriptSheet.js';
import { ScriptPanel } from '../components/ScriptPanel.js';
import { SeatEditor } from '../components/SeatEditor.js';
import { SeatNotes } from '../components/SeatNotes.js';
import { SeatVoiceControls } from '../components/SeatVoiceControls.js';
import { SetupPanel, type SetupResult } from '../components/SetupPanel.js';
import { SpeakQueue } from '../components/SpeakQueue.js';
import { TownSquare } from '../components/TownSquare.js';
import { Dialog, IconButton, SideRail, type RailItem } from '../components/ui.js';
import { VideoTile } from '../components/VideoTile.js';
import { VoicePanel } from '../components/VoicePanel.js';
import { VoiceSettings } from '../components/VoiceSettings.js';
import { phaseLabel } from '../lib/game.js';
import { privateCallMenu } from '../lib/privateCallMenu.js';
import { safeImageUrl } from '../lib/url.js';
import type { ConnectionStatus, RoomConnection } from '../lib/useRoomConnection.js';
import { useChanged, useUnread } from '../lib/useUnread.js';
import { isTyping, type VoiceController } from '../lib/voice/useVoice.js';

export interface GameTableProps {
  state: RoomState;
  selfId: string;
  status: ConnectionStatus;
  shareUrl: string;
  connection: RoomConnection;
  voice: VoiceController;
  actionError: string | undefined;
  onDismissError: () => void;
  onResult: (res: SetupResult) => void;
  onLeave: () => void;
  onKick: (playerId: string) => void;
}

const hintClass = 'rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-400';

/**
 * The full-screen room: the town square fills the screen, everything else sits behind edge
 * rails (drawers) and toolbar dialogs so the board stays uncluttered.
 */
export function GameTable({
  state,
  selfId,
  status,
  shareUrl,
  connection,
  voice,
  actionError,
  onDismissError,
  onResult,
  onLeave,
  onKick,
}: GameTableProps) {
  const { setup, game } = state;
  const isStoryteller = state.storytellerId === selfId;
  const ownSeat = setup.seats.find((s) => s.playerId === selfId);
  const ownRole = setup.script?.roles.find((r) => r.id === ownSeat?.roleId);
  const running = game.phase === 'night' || game.phase === 'day';
  const background = safeImageUrl(setup.script?.meta.background);

  const [left, setLeft] = useState<string>();
  const [right, setRight] = useState<string>();
  const [dialog, setDialog] = useState<'players' | 'script' | 'setup' | 'settings' | undefined>(
    isStoryteller && game.phase === 'setup' && !setup.script ? 'script' : undefined,
  );
  const storytellerSetup = isStoryteller && game.phase === 'setup';
  const openDialog =
    (dialog === 'setup' || dialog === 'script') && !storytellerSetup ? undefined : dialog;
  const [selectedSeatId, setSelectedSeatId] = useState<string>();
  const [notesSeatId, setNotesSeatId] = useState<string>();
  const selected = setup.seats.some((s) => s.id === selectedSeatId) ? selectedSeatId : undefined;
  const selectedPlayerId = setup.seats.find((s) => s.id === selected)?.playerId;

  // Players ask to speak with a raised hand; during a nomination the same key votes.
  const handRaised = game.speakQueue.includes(selfId);
  const toggleSpeakHand = () => void connection.game.setSpeakHand(!handRaised).then(onResult);
  const onSpaceKey = useEffectEvent(() => {
    if (!ownSeat) return;
    const open = game.phase === 'day' && game.nominations.find((n) => n.status !== 'closed');
    if (open && (ownSeat.alive || !ownSeat.ghostVoteUsed)) {
      void connection.game.setHand(!(open.hands[ownSeat.id] ?? false)).then(onResult);
    } else {
      toggleSpeakHand();
    }
  });
  useEffect(() => {
    if (isStoryteller) return;
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (isTyping(e.target) || (e.target instanceof HTMLElement && e.target.closest('button'))) {
        return;
      }
      e.preventDefault();
      onSpaceKey();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [isStoryteller]);

  const chat = chatCounts(connection.chat, selfId);
  const unreadWhispers = useUnread(chat.whispers, left === 'chat');
  const unreadChat = useUnread(chat.other, left === 'chat');
  const unreadInfo = useUnread(isStoryteller ? 0 : game.info.length, left === 'game');
  const phaseChanged = useChanged(
    `${game.phase}:${game.nightNumber}:${game.dayNumber}`,
    left === 'game',
  );
  const invites = state.voice.invites.filter((i) => i.toId === selfId).length;
  const alive = setup.seats.filter((s) => s.alive).length;

  const gamePanel = isStoryteller ? (
    <>
      <GamePanel
        state={state}
        actions={{
          game: connection.game,
          restoreGhostVotes: connection.grimoire.restoreGhostVotes,
        }}
        onResult={onResult}
      />
      <DayPanel state={state} selfId={selfId} actions={connection.game} onResult={onResult} />
      {running && (
        <InfoComposer state={state} sendInfo={connection.game.sendInfo} onResult={onResult} />
      )}
    </>
  ) : (
    <>
      {setup.script && ownSeat ? (
        <MyCharacter role={ownRole} alignment={ownSeat.alignment} alive={ownSeat.alive} />
      ) : (
        <p className={hintClass}>
          {setup.script
            ? 'You do not have a seat yet.'
            : 'Waiting for the storyteller to choose a script…'}
        </p>
      )}
      <DayPanel state={state} selfId={selfId} actions={connection.game} onResult={onResult} />
      <InfoInbox state={state} />
    </>
  );

  const leftItems: RailItem[] = [
    {
      id: 'game',
      label: 'Game',
      badges: [
        { count: unreadInfo, label: 'new private info', tone: 'violet' },
        { count: phaseChanged && unreadInfo === 0 ? 1 : 0, label: 'phase changed', tone: 'dot' },
      ],
      content: gamePanel,
    },
    {
      id: 'voice',
      label: 'Voice',
      movable: true,
      badges: [{ count: invites, label: 'private call requests', tone: 'violet' }],
      content: (
        <VoicePanel state={state} selfId={selfId} controller={voice} actions={connection.voice} />
      ),
    },
    {
      id: 'chat',
      label: 'Chat',
      movable: true,
      badges: [
        { count: unreadWhispers, label: 'unread whispers', tone: 'violet' },
        { count: unreadChat, label: 'unread messages' },
      ],
      content: (
        <ChatPanel
          state={state}
          selfId={selfId}
          messages={connection.chat}
          send={connection.sendChat}
          visible={left === 'chat'}
        />
      ),
    },
  ];

  const rightItems: RailItem[] = [
    {
      id: 'characters',
      label: 'Characters',
      content: (
        <>
          {setup.tokens.length > 0 && (
            <section
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-4"
              aria-label="In play"
            >
              <h3 className="mb-2 text-sm uppercase tracking-widest text-slate-400">In play</h3>
              <ul>
                {setup.tokens.map((t) => (
                  <RoleLine key={t.id} role={t} />
                ))}
              </ul>
            </section>
          )}
          {setup.script ? (
            <ScriptSheet script={setup.script} />
          ) : (
            <p className={hintClass}>No script chosen yet.</p>
          )}
        </>
      ),
    },
  ];
  if (isStoryteller && game.phase === 'night') {
    rightItems.push({
      id: 'night',
      label: 'Night order',
      content: <NightOrderPanel state={state} />,
    });
  }
  if (isStoryteller) {
    rightItems.push({
      id: 'grimoire',
      label: 'Grimoire',
      content: selected ? (
        <>
          <SeatEditor
            state={state}
            seatId={selected}
            actions={{ grimoire: connection.grimoire, assignRole: connection.setup.assignRole }}
            onResult={onResult}
          />
          {selectedPlayerId && (
            <SeatVoiceControls
              state={state}
              selfId={selfId}
              playerId={selectedPlayerId}
              actions={connection.voice}
            />
          )}
        </>
      ) : (
        <p className={hintClass}>
          Select a seat in the town square to edit its grimoire and voice.
        </p>
      ),
    });
  }

  let emptyBoard: ReactNode = null;
  if (setup.seats.length === 0) {
    emptyBoard = isStoryteller ? (
      <>
        <p className="text-slate-300">No one is seated yet.</p>
        {game.phase === 'setup' && (
          <button
            type="button"
            className="rounded-md bg-indigo-500 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-400"
            onClick={() => setDialog(setup.script ? 'setup' : 'script')}
          >
            {setup.script ? 'Open setup' : 'Choose script'}
          </button>
        )}
      </>
    ) : (
      <p className="text-slate-400">
        {setup.script
          ? 'Waiting for the storyteller to seat the players…'
          : 'Waiting for the storyteller to choose a script…'}
      </p>
    );
  }

  const connected = voice.state.status !== 'idle';
  // Deafened users are always muted as well.
  const micMuted = voice.state.selfMuted || voice.state.deafened;
  const names = new Map(state.participants.map((p) => [p.id, p.name]));
  const videoUsable =
    voice.state.status === 'connected' &&
    voice.state.videoSupported &&
    state.voice.videoAvailable &&
    state.voice.videoAllowed;
  const videoOf = new Map(voice.state.videos.map((v) => [v.speakerId, v]));
  const seatedIds = new Set(setup.seats.map((s) => s.playerId));
  const ownChannel = state.voice.channels.find((c) => c.memberIds.includes(selfId));
  const inPrivate = ownChannel !== undefined && ownChannel.id !== SQUARE_CHANNEL_ID;
  const notesSeat = setup.seats.find((s) => s.id === notesSeatId);
  const seatMenu = (seat: SeatView) => [
    ...privateCallMenu(state, selfId, seat.playerId, connection.voice, onResult),
    ...(isStoryteller ? [] : [{ label: 'Notes…', onClick: () => setNotesSeatId(seat.id) }]),
  ];
  // The storyteller has no seat; players reach them through their tile in the top left corner.
  const storytellerMenu = isStoryteller
    ? []
    : privateCallMenu(state, selfId, state.storytellerId, connection.voice, onResult);

  // People without a camera get a placeholder of the same size, so the layout never shifts.
  // Seat tiles fill the width of their seat card; the storyteller's tile has a fixed size.
  const tileClass = 'aspect-square w-36 rounded-lg border border-slate-700';
  const seatTileClass = 'block aspect-square w-full';
  const placeholder = (label: string, className = tileClass): ReactNode => (
    <div
      role="img"
      aria-label={label}
      className={`${className} flex items-center justify-center bg-slate-900/80 text-slate-600`}
    >
      <CameraIcon off />
    </div>
  );
  const seatVideo = (playerId: string): ReactNode => {
    if (playerId === selfId) {
      return voice.state.localVideo ? (
        <VideoTile
          track={voice.state.localVideo}
          label="Your camera"
          mirrored
          className={seatTileClass}
        />
      ) : (
        placeholder('Your camera is off', seatTileClass)
      );
    }
    const video = videoOf.get(playerId);
    const name = names.get(playerId) ?? 'Unknown';
    return video ? (
      <VideoTile
        track={video.track}
        consumerId={video.consumerId}
        onReport={voice.reportTile}
        label={`Camera of ${name}`}
        className={seatTileClass}
      />
    ) : (
      placeholder(`No camera from ${name}`, seatTileClass)
    );
  };
  // Larger tiles for whoever has no seat (e.g. the storyteller) and, in a private call or with the
  // storyteller, for everyone in the conversation.
  // The storyteller's camera always sits in the top left corner instead.
  const stageVideos = voice.state.videos.filter(
    (v) => v.speakerId !== state.storytellerId && (inPrivate || !seatedIds.has(v.speakerId)),
  );
  const stageSelf =
    !isStoryteller && voice.state.localVideo !== undefined && (inPrivate || !seatedIds.has(selfId));
  const storytellerVideo = isStoryteller ? undefined : videoOf.get(state.storytellerId);
  const storytellerTile = isStoryteller ? (
    voice.state.localVideo ? (
      <VideoTile
        track={voice.state.localVideo}
        label="Your camera"
        mirrored
        className={tileClass}
      />
    ) : (
      placeholder('Your camera is off')
    )
  ) : storytellerVideo ? (
    <VideoTile
      track={storytellerVideo.track}
      consumerId={storytellerVideo.consumerId}
      onReport={voice.reportTile}
      label="Camera of the storyteller"
      className={tileClass}
    />
  ) : (
    placeholder('No camera from the storyteller')
  );

  const storytellerName = names.get(state.storytellerId) ?? 'Storyteller';
  // The storyteller has no seat: their camera and name sit in the top left corner instead.
  const storytellerSpot = (
    <div className="flex flex-col items-center gap-0.5 p-1">
      {storytellerTile}
      <span className="max-w-36 truncate rounded px-1 text-xs text-slate-200">
        {isStoryteller ? `${storytellerName} (you)` : storytellerName}
      </span>
      <span className="text-[0.65rem] text-slate-400">Storyteller</span>
    </div>
  );

  return (
    <div className="fixed inset-0 overflow-hidden bg-slate-950 text-slate-100">
      {background && (
        <img
          src={background}
          alt=""
          aria-hidden
          data-testid="script-background"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-30"
        />
      )}
      <div className="absolute inset-0 flex items-center justify-center px-12 py-14">
        <div style={{ width: 'min(100%, calc(100dvh - 7rem))' }}>
          {emptyBoard ? (
            <section
              aria-label="Town square"
              className="mx-auto flex aspect-square w-full flex-col items-center justify-center gap-3 p-8 text-center"
            >
              {emptyBoard}
            </section>
          ) : (
            <TownSquare
              fill
              state={state}
              selfId={selfId}
              selectedSeatId={selected}
              speakingIds={voice.state.speaking}
              seatVideo={seatVideo}
              onSelectSeat={
                isStoryteller
                  ? (id) => {
                      const deselect = selected === id;
                      setSelectedSeatId(deselect ? undefined : id);
                      setRight(deselect ? undefined : 'grimoire');
                    }
                  : undefined
              }
              seatMenu={seatMenu}
              onSetHand={isStoryteller ? undefined : (raised) => connection.game.setHand(raised)}
              onResult={onResult}
            />
          )}
        </div>
      </div>

      <div className="absolute left-3 top-3 z-30">
        {isStoryteller ? (
          storytellerSpot
        ) : (
          <ActionMenu label={`Actions for ${storytellerName}`} items={storytellerMenu}>
            {storytellerSpot}
          </ActionMenu>
        )}
        <SpeakQueue state={state} selfId={selfId} actions={connection.game} onResult={onResult} />
      </div>
      <div
        className="absolute right-3 top-3 z-30 flex items-center gap-2"
        role="toolbar"
        aria-label="Room"
      >
        {state.voice.available &&
          (connected ? (
            <>
              <IconButton
                label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                pressed={micMuted}
                disabled={!voice.state.micAvailable}
                onClick={() => voice.setSelfMuted(!micMuted)}
              >
                <MicIcon muted={micMuted || !voice.state.micAvailable} />
              </IconButton>
              <IconButton
                label={voice.state.deafened ? 'Undeafen' : 'Deafen'}
                pressed={voice.state.deafened}
                onClick={() => voice.setDeafened(!voice.state.deafened)}
              >
                <HeadphonesIcon off={voice.state.deafened} />
              </IconButton>
            </>
          ) : (
            <IconButton label="Connecting to voice chat" disabled>
              <MicIcon muted />
            </IconButton>
          ))}
        {videoUsable && (
          <IconButton
            label={voice.state.cameraOn ? 'Turn camera off' : 'Turn camera on'}
            pressed={!voice.state.cameraOn}
            disabled={voice.state.cameraStarting}
            onClick={() => (voice.state.cameraOn ? voice.stopCamera() : voice.startCamera())}
          >
            <CameraIcon off={!voice.state.cameraOn} />
          </IconButton>
        )}
        {state.voice.available && (
          <IconButton label="Settings" onClick={() => setDialog('settings')}>
            <SettingsIcon />
          </IconButton>
        )}
        {!isStoryteller && ownSeat && (
          <IconButton
            label={handRaised ? 'Lower your hand' : 'Raise your hand to speak (Space)'}
            pressed={handRaised}
            pressedTone="on"
            onClick={toggleSpeakHand}
          >
            <Hand size={20} aria-hidden />
          </IconButton>
        )}
        <IconButton label="Players" onClick={() => setDialog('players')}>
          <UsersIcon />
        </IconButton>
        {storytellerSetup && (
          <>
            <IconButton label="Script" onClick={() => setDialog('script')}>
              <ScriptIcon />
            </IconButton>
            <IconButton label="Game setup" onClick={() => setDialog('setup')}>
              <SetupIcon />
            </IconButton>
          </>
        )}
      </div>

      <div className="absolute left-1/2 top-3 z-30 flex w-max max-w-[50vw] -translate-x-1/2 flex-col items-center gap-2">
        {status === 'reconnecting' && (
          <p role="status" className="rounded-md bg-amber-500/15 px-4 py-2 text-sm text-amber-200">
            Connection lost – reconnecting…
          </p>
        )}
        {actionError && (
          <div
            role="alert"
            className="flex items-center gap-3 rounded-md border border-red-500/40 bg-red-950/90 px-4 py-2 text-sm text-red-200"
          >
            {actionError}
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={onDismissError}
              className="text-lg leading-none"
            >
              ×
            </button>
          </div>
        )}
      </div>

      {(stageVideos.length > 0 || stageSelf) && (
        <ul
          aria-label="Video"
          className="absolute bottom-3 left-1/2 z-10 flex max-w-[calc(100vw-16rem)] -translate-x-1/2 gap-2 overflow-x-auto"
        >
          {stageVideos.map((v) => (
            <li key={v.consumerId} className="flex shrink-0 flex-col items-center gap-0.5">
              <VideoTile
                track={v.track}
                consumerId={v.consumerId}
                onReport={voice.reportTile}
                label={`Camera of ${names.get(v.speakerId) ?? 'Unknown'}`}
                className="aspect-square w-36 rounded-lg border border-slate-700"
              />
              <span className="text-xs text-slate-300">{names.get(v.speakerId) ?? 'Unknown'}</span>
            </li>
          ))}
          {stageSelf && voice.state.localVideo && (
            <li className="flex shrink-0 flex-col items-center gap-0.5">
              <VideoTile
                track={voice.state.localVideo}
                label="Your camera"
                mirrored
                className="aspect-square w-24 rounded-lg border border-slate-700"
              />
              <span className="text-xs text-slate-300">You</span>
            </li>
          )}
        </ul>
      )}

      <SideRail side="left" label="Room panels" items={leftItems} open={left} onOpen={setLeft} />
      <SideRail
        side="right"
        label="Reference panels"
        items={rightItems}
        open={right}
        onOpen={setRight}
      />

      <div className="absolute bottom-3 right-3 z-10 text-right text-xs text-slate-400">
        <p className="font-semibold text-slate-300">
          {game.phase === 'setup' ? 'Setup' : phaseLabel(game)}
        </p>
        {setup.seats.length > 0 && (
          <p>
            {alive} / {setup.seats.length} alive
          </p>
        )}
        <p className="font-mono">{state.code}</p>
      </div>

      {openDialog === 'players' && (
        <Dialog title="Players" onClose={() => setDialog(undefined)}>
          <LobbyView
            state={state}
            selfId={selfId}
            shareUrl={shareUrl}
            onLeave={onLeave}
            onKick={onKick}
            volumes={voice.state.status === 'connected' ? voice.state.volumes : undefined}
            onVolume={voice.setVolume}
          />
        </Dialog>
      )}
      {openDialog === 'settings' && (
        <Dialog title="Settings" onClose={() => setDialog(undefined)}>
          <VoiceSettings
            controller={voice}
            videoAllowed={state.voice.videoAvailable && state.voice.videoAllowed}
          />
        </Dialog>
      )}
      {openDialog === 'script' && (
        <Dialog title="Script" onClose={() => setDialog(undefined)}>
          <ScriptPanel state={state} actions={connection.setup} onResult={onResult} />
        </Dialog>
      )}
      {notesSeat && !isStoryteller && (
        <Dialog
          title={`Notes: ${names.get(notesSeat.playerId) ?? 'Unknown'}`}
          onClose={() => setNotesSeatId(undefined)}
        >
          <SeatNotes
            state={state}
            seatId={notesSeat.id}
            actions={connection.notes}
            onResult={onResult}
          />
        </Dialog>
      )}
      {openDialog === 'setup' && (
        <Dialog title="Game setup" onClose={() => setDialog(undefined)}>
          <SetupPanel
            state={state}
            actions={connection.setup}
            onResult={onResult}
            onChooseScript={() => setDialog('script')}
          />
        </Dialog>
      )}
    </div>
  );
}

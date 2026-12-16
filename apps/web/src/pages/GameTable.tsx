import { useState, type ReactNode } from 'react';
import type { RoomState } from '@townsquare/shared';
import { ChatPanel, chatCounts } from '../components/ChatPanel.js';
import { DayPanel } from '../components/DayPanel.js';
import { GamePanel, NightOrderPanel } from '../components/GamePanel.js';
import { MicIcon, SetupIcon, UsersIcon } from '../components/icons.js';
import { InfoComposer, InfoInbox } from '../components/InfoPanel.js';
import { LobbyView } from '../components/LobbyView.js';
import { MyCharacter, RoleLine, ScriptSheet } from '../components/ScriptSheet.js';
import { SeatEditor } from '../components/SeatEditor.js';
import { SetupPanel, type SetupResult } from '../components/SetupPanel.js';
import { Token } from '../components/Token.js';
import { TownSquare } from '../components/TownSquare.js';
import { Dialog, IconButton, SideRail, type RailItem } from '../components/ui.js';
import { VoicePanel } from '../components/VoicePanel.js';
import { phaseLabel } from '../lib/game.js';
import type { ConnectionStatus, RoomConnection } from '../lib/useRoomConnection.js';
import { useChanged, useUnread } from '../lib/useUnread.js';
import type { VoiceController } from '../lib/voice/useVoice.js';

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
  const selfName = state.participants.find((p) => p.id === selfId)?.name ?? '';
  const running = game.phase === 'night' || game.phase === 'day';

  const [left, setLeft] = useState<string>();
  const [right, setRight] = useState<string>();
  const [dialog, setDialog] = useState<'players' | 'setup' | undefined>(
    isStoryteller && game.phase === 'setup' && !setup.script ? 'setup' : undefined,
  );
  const openDialog =
    dialog === 'setup' && (!isStoryteller || game.phase !== 'setup') ? undefined : dialog;
  const [selectedSeatId, setSelectedSeatId] = useState<string>();
  const selected = setup.seats.some((s) => s.id === selectedSeatId) ? selectedSeatId : undefined;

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
      badges: [{ count: invites, label: 'whisper invites', tone: 'violet' }],
      content: (
        <VoicePanel state={state} selfId={selfId} controller={voice} actions={connection.voice} />
      ),
    },
    {
      id: 'chat',
      label: 'Chat',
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
        <SeatEditor
          state={state}
          seatId={selected}
          actions={{ grimoire: connection.grimoire, assignRole: connection.setup.assignRole }}
          onResult={onResult}
        />
      ) : (
        <p className={hintClass}>Select a seat in the town square to edit its grimoire.</p>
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
            onClick={() => setDialog('setup')}
          >
            Open setup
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

  return (
    <div className="fixed inset-0 overflow-hidden bg-slate-950 text-slate-100">
      <div className="absolute inset-0 flex items-center justify-center px-12 py-14">
        <div style={{ width: 'min(100%, calc(100dvh - 7rem))' }}>
          {emptyBoard ? (
            <section
              aria-label="Town square"
              className="mx-auto flex aspect-square w-full flex-col items-center justify-center gap-3 rounded-full border border-dashed border-slate-700 p-8 text-center"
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
              onSelectSeat={
                isStoryteller
                  ? (id) => {
                      const deselect = selected === id;
                      setSelectedSeatId(deselect ? undefined : id);
                      setRight(deselect ? undefined : 'grimoire');
                    }
                  : undefined
              }
              onSetHand={isStoryteller ? undefined : (raised) => connection.game.setHand(raised)}
              onResult={onResult}
            />
          )}
        </div>
      </div>

      <div className="absolute left-3 top-3 z-30 flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/90 py-1.5 pl-1.5 pr-4">
        {isStoryteller ? (
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-indigo-500/30 text-sm font-bold text-indigo-100">
            ST
          </span>
        ) : (
          <Token
            role={ownRole}
            alignment={ownSeat?.alignment}
            size="sm"
            dead={ownSeat?.alive === false}
          />
        )}
        <div className="leading-tight">
          <p className="font-semibold">{selfName}</p>
          <p className="text-xs text-slate-400">
            {isStoryteller
              ? 'Storyteller'
              : (ownRole?.name ?? (ownSeat ? 'Unknown character' : 'Not seated'))}
          </p>
        </div>
      </div>

      <div
        className="absolute right-3 top-3 z-30 flex items-center gap-2"
        role="toolbar"
        aria-label="Room"
      >
        {state.voice.available &&
          (connected ? (
            <IconButton
              label={voice.state.selfMuted ? 'Unmute microphone' : 'Mute microphone'}
              pressed={voice.state.selfMuted}
              onClick={() => voice.setSelfMuted(!voice.state.selfMuted)}
            >
              <MicIcon muted={voice.state.selfMuted} />
            </IconButton>
          ) : (
            <IconButton label="Join voice chat" onClick={voice.join}>
              <MicIcon muted />
            </IconButton>
          ))}
        <IconButton label="Players" onClick={() => setDialog('players')}>
          <UsersIcon />
        </IconButton>
        {isStoryteller && game.phase === 'setup' && (
          <IconButton label="Setup" onClick={() => setDialog('setup')}>
            <SetupIcon />
          </IconButton>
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
          />
        </Dialog>
      )}
      {openDialog === 'setup' && (
        <Dialog title="Setup" onClose={() => setDialog(undefined)}>
          <SetupPanel state={state} actions={connection.setup} onResult={onResult} />
        </Dialog>
      )}
    </div>
  );
}

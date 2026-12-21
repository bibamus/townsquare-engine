import type { AckResponse, RoomState } from '@townsquare/shared';
import { Hand } from 'lucide-react';
import type { GameActions } from '../lib/useRoomConnection.js';

export interface SpeakQueueProps {
  state: RoomState;
  selfId: string;
  actions: Pick<GameActions, 'setSpeakHand' | 'clearSpeakQueue'>;
  onResult: (res: AckResponse) => void;
}

/** Players asking to speak, in order; the storyteller can lower their hands. */
export function SpeakQueue({ state, selfId, actions, onResult }: SpeakQueueProps) {
  const queue = state.game.speakQueue;
  if (queue.length === 0) return null;
  const isStoryteller = state.storytellerId === selfId;
  const names = new Map(state.participants.map((p) => [p.id, p.name]));

  return (
    <section
      aria-label="Asking to speak"
      className="flex w-40 flex-col gap-1 rounded-lg border border-slate-700 bg-slate-900/90 p-2 text-xs"
    >
      <h2 className="flex items-center gap-1 font-semibold text-amber-300">
        <Hand size={12} aria-hidden /> Asking to speak
      </h2>
      <ol className="flex flex-col gap-0.5">
        {queue.map((playerId, i) => {
          const name = names.get(playerId) ?? 'Unknown';
          return (
            <li key={playerId} className="flex items-center gap-1">
              <span className="w-4 text-right text-slate-400">{i + 1}.</span>
              <span className="min-w-0 flex-1 truncate text-slate-100">
                {playerId === selfId ? `${name} (you)` : name}
              </span>
              {isStoryteller && (
                <button
                  type="button"
                  className="text-slate-400 hover:text-red-300"
                  aria-label={`Lower ${name}'s hand`}
                  onClick={() => void actions.setSpeakHand(false, playerId).then(onResult)}
                >
                  ×
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {isStoryteller && queue.length > 1 && (
        <button
          type="button"
          className="self-end text-slate-400 underline hover:text-slate-200"
          onClick={() => void actions.clearSpeakQueue().then(onResult)}
        >
          Lower all
        </button>
      )}
    </section>
  );
}

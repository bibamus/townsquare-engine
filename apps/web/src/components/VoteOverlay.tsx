import { useState } from 'react';
import type { AckResponse, NominationView, RoomState } from '@townsquare/shared';
import { clockSeat, handState, seatNames } from '../lib/game.js';
import { Button } from './ui.js';

export interface VoteOverlayProps {
  state: RoomState;
  selfId: string;
  nomination: NominationView;
  /** Players: raise or lower their own hand. */
  onSetHand?: (raised: boolean) => Promise<AckResponse>;
  onResult?: (res: AckResponse) => void;
}

/** The current (or last) nomination in the middle of the town square. */
export function VoteOverlay({ state, selfId, nomination, onSetHand, onResult }: VoteOverlayProps) {
  const { game, setup } = state;
  const [busy, setBusy] = useState(false);
  const names = seatNames(state);
  const name = (seatId: string | undefined) => (seatId && names.get(seatId)) ?? '—';
  const pointer = clockSeat(nomination);
  const closed = nomination.status === 'closed';
  const voting = nomination.status === 'voting';
  const tally = nomination.tally ?? '?';

  const isStoryteller = state.storytellerId === selfId;
  const ownSeat = isStoryteller ? undefined : setup.seats.find((s) => s.playerId === selfId);
  const hand = ownSeat && !closed ? handState(nomination, ownSeat) : undefined;

  const toggle = async () => {
    if (!hand || !onSetHand) return;
    setBusy(true);
    try {
      onResult?.(await onSetHand(!hand.raised));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`flex max-w-[55%] flex-col items-center gap-1 rounded-xl border px-3 py-2 text-center ${closed ? 'border-slate-700 bg-slate-950/70' : 'border-indigo-500/50 bg-slate-950/80'}`}
      aria-label="Vote"
      role="region"
    >
      <p className="text-xs uppercase tracking-wider text-slate-400">
        {closed ? 'Last vote' : voting ? 'Voting' : 'Nomination'}
        {nomination.hidden && <span className="ml-1 text-amber-200">(hidden)</span>}
      </p>
      <p className="text-sm font-semibold text-slate-100">
        {name(nomination.nominatorSeatId)} → {name(nomination.nomineeSeatId)}
      </p>
      {nomination.status !== 'pending' && (
        <p className="text-sm text-slate-200" data-testid="vote-tally">
          <span className="text-lg font-bold text-amber-200">{tally}</span> / {game.voteThreshold}{' '}
          votes
        </p>
      )}
      {!closed && (
        <p className="text-xs text-slate-400" role="status">
          {voting ? `Clock hand: ${name(pointer)}` : 'Waiting for the vote to start'}
        </p>
      )}
      {hand && onSetHand && (
        <Button
          className="mt-1 px-5 py-3 text-base"
          variant={hand.raised ? 'primary' : 'secondary'}
          disabled={busy || hand.locked || !hand.canRaise}
          aria-pressed={hand.raised}
          onClick={() => void toggle()}
        >
          {hand.locked
            ? hand.raised
              ? 'You voted ✋'
              : 'You did not vote'
            : hand.raised
              ? 'Lower hand'
              : ownSeat!.alive
                ? 'Raise hand ✋'
                : 'Raise hand (ghost vote) ✋'}
        </Button>
      )}
    </div>
  );
}

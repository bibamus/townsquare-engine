import { useMemo, useState } from 'react';
import {
  DEFAULT_VOTE_SECONDS,
  VOTE_SECONDS_MAX,
  VOTE_SECONDS_MIN,
  clockOrder,
  hasHiddenVotes,
  voteMultiplier,
  type AckResponse,
  type NominationView,
  type RoomState,
} from '@townsquare/shared';
import { clockSeat, openNomination, rolesInPlay, seatNames } from '../lib/game.js';
import { inputClass, panelClass, useAction } from '../lib/useAction.js';
import type { GameActions } from '../lib/useRoomConnection.js';
import { Button } from './ui.js';

export interface DayPanelProps {
  state: RoomState;
  selfId: string;
  actions: GameActions;
  onResult: (res: AckResponse) => void;
}

/** Nominations, voting and the execution of the current day. */
export function DayPanel({ state, selfId, actions, onResult }: DayPanelProps) {
  const { game, setup } = state;
  const isStoryteller = state.storytellerId === selfId;
  const { busy, run } = useAction(onResult);
  const names = seatNames(state);
  const name = (seatId: string | null | undefined) => (seatId && names.get(seatId)) ?? 'Unknown';
  const ownSeat = setup.seats.find((s) => s.playerId === selfId);
  const open = openNomination(game);
  const closed = game.nominations.filter((n) => n.status === 'closed');
  const decided = game.execution !== undefined;

  if (game.phase !== 'day') return null;

  return (
    <section className={panelClass} aria-label="Nominations" aria-busy={busy}>
      <header>
        <h2 className="text-lg font-semibold">Day {game.dayNumber}</h2>
        <p className="text-sm text-slate-400">
          {game.voteThreshold} {game.voteThreshold === 1 ? 'vote' : 'votes'} needed to put a player
          on the block.
        </p>
      </header>

      <p className="text-sm" data-testid="block">
        {game.block === null
          ? 'Nobody is on the block.'
          : game.block.seatId === null
            ? `Tied at ${game.block.votes} votes: nobody is on the block.`
            : `On the block: ${name(game.block.seatId)} (${game.block.votes} votes)`}
      </p>
      {decided && (
        <p className="text-sm font-semibold text-red-300" role="status">
          {game.execution === null
            ? 'Nobody was executed today.'
            : `${name(game.execution)} was executed.`}
        </p>
      )}

      {closed.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm" aria-label="Today's nominations">
          {closed.map((n) => (
            <li key={n.id} className="flex justify-between gap-2 text-slate-300">
              <span>
                {name(n.nominatorSeatId)} → {name(n.nomineeSeatId)}
              </span>
              <span>{n.tally ?? '?'} votes</span>
            </li>
          ))}
        </ul>
      )}

      {open ? (
        <OpenNomination
          state={state}
          nomination={open}
          isStoryteller={isStoryteller}
          ownSeatId={ownSeat?.id}
          busy={busy}
          run={run}
          actions={actions}
        />
      ) : (
        !decided && (
          <NominateForm
            state={state}
            isStoryteller={isStoryteller}
            ownSeatId={ownSeat?.id}
            busy={busy}
            onNominate={(nominee, nominator) =>
              void run(() => actions.nominate(nominee, nominator))
            }
          />
        )
      )}

      {isStoryteller && !decided && open?.status !== 'voting' && (
        <ExecuteForm
          state={state}
          busy={busy}
          onExecute={(seatId) => void run(() => actions.execute(seatId))}
        />
      )}
    </section>
  );
}

function NominateForm({
  state,
  isStoryteller,
  ownSeatId,
  busy,
  onNominate,
}: {
  state: RoomState;
  isStoryteller: boolean;
  ownSeatId: string | undefined;
  busy: boolean;
  onNominate: (nomineeSeatId: string, nominatorSeatId?: string) => void;
}) {
  const { setup, game } = state;
  const names = seatNames(state);
  const [nominator, setNominator] = useState('');
  const [nominee, setNominee] = useState('');
  const ownSeat = setup.seats.find((s) => s.id === ownSeatId);

  if (!isStoryteller) {
    if (!ownSeat) return null;
    if (!ownSeat.alive)
      return <p className="text-sm text-slate-500">Dead players cannot nominate.</p>;
    if (game.nominations.some((n) => n.nominatorSeatId === ownSeat.id)) {
      return <p className="text-sm text-slate-500">You have already nominated today.</p>;
    }
  }
  const nominated = new Set(game.nominations.map((n) => n.nomineeSeatId));
  const nominees = setup.seats.filter((s) => isStoryteller || !nominated.has(s.id));

  return (
    <div className="flex flex-wrap gap-2">
      {isStoryteller && (
        <select
          className={`${inputClass} min-w-0 flex-1`}
          aria-label="Nominator"
          value={nominator}
          onChange={(e) => setNominator(e.target.value)}
        >
          <option value="">Nominator…</option>
          {setup.seats.map((s) => (
            <option key={s.id} value={s.id}>
              {names.get(s.id)}
              {!s.alive && ' (dead)'}
            </option>
          ))}
        </select>
      )}
      <select
        className={`${inputClass} min-w-0 flex-1`}
        aria-label="Nominee"
        value={nominee}
        onChange={(e) => setNominee(e.target.value)}
      >
        <option value="">Nominate…</option>
        {nominees.map((s) => (
          <option key={s.id} value={s.id}>
            {names.get(s.id)}
            {nominated.has(s.id) && ' (nominated)'}
          </option>
        ))}
      </select>
      <Button
        disabled={busy || !nominee || (isStoryteller && !nominator)}
        onClick={() => {
          onNominate(nominee, isStoryteller ? nominator : undefined);
          setNominee('');
          setNominator('');
        }}
      >
        Nominate
      </Button>
    </div>
  );
}

function OpenNomination({
  state,
  nomination,
  isStoryteller,
  ownSeatId,
  busy,
  run,
  actions,
}: {
  state: RoomState;
  nomination: NominationView;
  isStoryteller: boolean;
  ownSeatId: string | undefined;
  busy: boolean;
  run: (action: () => Promise<AckResponse>) => Promise<AckResponse>;
  actions: GameActions;
}) {
  const { setup } = state;
  const names = seatNames(state);
  const inPlay = useMemo(() => rolesInPlay(state), [state]);
  const hiddenSuggested = inPlay.some(hasHiddenVotes);
  const multiplierOptions = useMemo(
    () =>
      [...new Set(inPlay.map(voteMultiplier).filter((m): m is number => m !== undefined))].sort(
        (a, b) => a - b,
      ),
    [inPlay],
  );
  const [hidden, setHidden] = useState(hiddenSuggested);
  const [seconds, setSeconds] = useState(DEFAULT_VOTE_SECONDS);
  const pointer = clockSeat(nomination);
  const voting = nomination.status === 'voting';
  const order =
    nomination.order.length > 0
      ? nomination.order
      : clockOrder(
          setup.seats.map((s) => s.id),
          nomination.nomineeSeatId,
        );
  const locked = (seatId: string) =>
    voting && nomination.order.indexOf(seatId) < nomination.clockIndex;

  const ownSeat = setup.seats.find((s) => s.id === ownSeatId);
  const ownRaised = ownSeat ? (nomination.hands[ownSeat.id] ?? false) : false;
  const canRaise = ownSeat && (ownSeat.alive || !ownSeat.ghostVoteUsed || ownRaised);

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-indigo-500/40 bg-indigo-500/5 p-3">
      <p className="font-medium">
        {names.get(nomination.nominatorSeatId)} nominates {names.get(nomination.nomineeSeatId)}
        {nomination.hidden && <span className="ml-2 text-xs text-amber-200">(hidden vote)</span>}
      </p>
      <p className="text-sm text-slate-300" role="status">
        {voting
          ? `Clock hand: ${pointer ? names.get(pointer) : '—'} · ${nomination.tally ?? '?'} votes so far`
          : 'Waiting for the vote to start. Hands can already be raised.'}
      </p>

      {ownSeat && !isStoryteller && (
        <Button
          variant={ownRaised ? 'primary' : 'secondary'}
          disabled={busy || locked(ownSeat.id) || !canRaise}
          aria-pressed={ownRaised}
          onClick={() => void run(() => actions.setHand(!ownRaised))}
        >
          {locked(ownSeat.id)
            ? ownRaised
              ? 'You voted ✋'
              : 'You did not vote'
            : ownRaised
              ? 'Lower hand'
              : ownSeat.alive
                ? 'Raise hand ✋'
                : 'Raise hand (ghost vote) ✋'}
        </Button>
      )}

      {isStoryteller && (
        <>
          <ul className="flex flex-wrap gap-1" aria-label="Hands">
            {order.map((seatId) => {
              const seat = setup.seats.find((s) => s.id === seatId);
              const raised = nomination.hands[seatId] ?? false;
              const multiplier = nomination.multipliers[seatId];
              return (
                <li key={seatId}>
                  <button
                    type="button"
                    aria-pressed={raised}
                    disabled={busy || locked(seatId)}
                    onClick={() => void run(() => actions.setHand(!raised, seatId))}
                    className={`rounded-full px-2 py-0.5 text-xs ${raised ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-300'} ${pointer === seatId ? 'ring-2 ring-amber-300' : ''} ${locked(seatId) ? 'opacity-60' : ''}`}
                  >
                    {raised && '✋ '}
                    {names.get(seatId)}
                    {seat && !seat.alive && (seat.ghostVoteUsed ? ' †' : ' †👻')}
                    {multiplier !== undefined && ` ×${multiplier}`}
                  </button>
                </li>
              );
            })}
          </ul>
          {nomination.status === 'pending' && (
            <>
              <details className="text-sm">
                <summary className="cursor-pointer text-slate-400">
                  Vote weights
                  {multiplierOptions.length > 0 && ' (a character in play changes them)'}
                </summary>
                <ul className="mt-2 grid grid-cols-2 gap-1">
                  {order.map((seatId) => (
                    <li key={seatId} className="flex items-center justify-between gap-1">
                      <span className="truncate">{names.get(seatId)}</span>
                      <select
                        className={`${inputClass} py-1`}
                        aria-label={`Vote weight ${names.get(seatId)}`}
                        value={nomination.multipliers[seatId] ?? 1}
                        disabled={busy}
                        onChange={(e) =>
                          void run(() =>
                            actions.setMultiplier(nomination.id, seatId, Number(e.target.value)),
                          )
                        }
                      >
                        {[
                          ...new Set([
                            0,
                            1,
                            2,
                            3,
                            ...multiplierOptions,
                            nomination.multipliers[seatId] ?? 1,
                          ]),
                        ]
                          .sort((a, b) => a - b)
                          .map((m) => (
                            <option key={m} value={m}>
                              ×{m}
                            </option>
                          ))}
                      </select>
                    </li>
                  ))}
                </ul>
              </details>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={hidden}
                    onChange={(e) => setHidden(e.target.checked)}
                  />
                  Hidden vote{hiddenSuggested && ' (suggested)'}
                </label>
                <label className="flex items-center gap-2">
                  Seconds per seat
                  <input
                    type="number"
                    className={`${inputClass} w-20 py-1`}
                    min={VOTE_SECONDS_MIN}
                    max={VOTE_SECONDS_MAX}
                    step={0.5}
                    value={seconds}
                    onChange={(e) => setSeconds(Number(e.target.value))}
                  />
                </label>
              </div>
            </>
          )}
          <div className="flex gap-2">
            {nomination.status === 'pending' && (
              <Button
                disabled={busy || !(seconds >= VOTE_SECONDS_MIN && seconds <= VOTE_SECONDS_MAX)}
                onClick={() =>
                  void run(() =>
                    actions.startVote(nomination.id, { hidden, secondsPerSeat: seconds }),
                  )
                }
              >
                Start vote
              </Button>
            )}
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void run(() => actions.cancelNomination(nomination.id))}
            >
              Cancel nomination
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function ExecuteForm({
  state,
  busy,
  onExecute,
}: {
  state: RoomState;
  busy: boolean;
  onExecute: (seatId: string | null) => void;
}) {
  const { game, setup } = state;
  const names = seatNames(state);
  const [choice, setChoice] = useState('');
  const blockSeat = game.block?.seatId ?? undefined;
  const target = choice || blockSeat || '';

  return (
    <div className="flex flex-col gap-2 border-t border-slate-800 pt-3">
      <h3 className="text-sm uppercase tracking-wider text-slate-400">Execution</h3>
      <div className="flex flex-wrap gap-2">
        <select
          className={`${inputClass} min-w-0 flex-1`}
          aria-label="Execute"
          value={target}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="">Choose a player…</option>
          {setup.seats.map((s) => (
            <option key={s.id} value={s.id}>
              {names.get(s.id)}
              {s.id === blockSeat && ' (on the block)'}
            </option>
          ))}
        </select>
        <Button variant="danger" disabled={busy || !target} onClick={() => onExecute(target)}>
          Execute
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => onExecute(null)}>
          No execution
        </Button>
      </div>
    </div>
  );
}

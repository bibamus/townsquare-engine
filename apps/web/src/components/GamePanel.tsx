import { useMemo, useState } from 'react';
import { nightSteps, type AckResponse, type Alignment, type RoomState } from '@townsquare/shared';
import { phaseLabel, rolesInPlay, rolesWithSpecial, seatNames, winnerLabel } from '../lib/game.js';
import { inputClass, panelClass, useAction } from '../lib/useAction.js';
import type { GameActions, GrimoireActions } from '../lib/useRoomConnection.js';
import { RichText } from './RichText.js';
import { Token } from './Token.js';
import { roleIndex } from './TownSquare.js';
import { Button } from './ui.js';

export interface GamePanelProps {
  state: RoomState;
  actions: {
    game: GameActions;
    restoreGhostVotes: GrimoireActions['restoreGhostVotes'];
  };
  onResult: (res: AckResponse) => void;
}

/** Storyteller controls for the phases of the game. */
export function GamePanel({ state, actions, onResult }: GamePanelProps) {
  const { game } = state;
  const { busy, run } = useAction(onResult);
  const [winner, setWinner] = useState<Alignment | ''>('');
  const inPlay = useMemo(() => rolesInPlay(state), [state]);
  const ghostVoteRoles = rolesWithSpecial(inPlay, 'ability', 'ghost-votes');
  const distributeRoles = rolesWithSpecial(inPlay, 'ability', 'distribute-roles');
  const running = game.phase === 'night' || game.phase === 'day';
  const names = seatNames(state);
  const dawnDeaths =
    game.phase === 'night'
      ? state.setup.seats.filter((s) => s.diesAtDawn).map((s) => names.get(s.id))
      : [];

  return (
    <section className={panelClass} aria-label="Game" aria-busy={busy}>
      <header className="flex items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{phaseLabel(game)}</h2>
        {game.phase === 'ended' && (
          <span className="text-sm text-amber-200">{winnerLabel(game.winner)}</span>
        )}
      </header>

      {game.phase === 'setup' && (
        <>
          <p className="text-sm text-slate-400">
            Starting the game locks the script and the character draw and begins the first night.
          </p>
          <Button disabled={busy} onClick={() => void run(actions.game.start)}>
            Start game
          </Button>
        </>
      )}

      {running && (
        <div className="flex flex-col gap-2">
          <Button disabled={busy} onClick={() => void run(actions.game.advance)}>
            {game.phase === 'night'
              ? `Start day ${game.nightNumber}`
              : `Start night ${game.dayNumber + 1}`}
          </Button>
          {dawnDeaths.length > 0 && (
            <p className="text-sm text-red-300" data-testid="dawn-deaths">
              Dies at dawn: {dawnDeaths.join(', ')}
            </p>
          )}
          <div className="flex gap-2">
            <select
              className={`${inputClass} min-w-0 flex-1`}
              aria-label="Winner"
              value={winner}
              onChange={(e) => setWinner(e.target.value as Alignment | '')}
            >
              <option value="">No winner</option>
              <option value="good">Good wins</option>
              <option value="evil">Evil wins</option>
            </select>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void run(() => actions.game.end(winner || null))}
            >
              End game
            </Button>
          </div>
        </div>
      )}

      {game.phase === 'ended' && (
        <>
          <p className="text-sm text-slate-400">
            The grimoire is revealed to everyone. A new game keeps the script, seats and characters
            but clears the grimoire.
          </p>
          <Button disabled={busy} onClick={() => void run(actions.game.reset)}>
            New game
          </Button>
        </>
      )}

      <div className="flex flex-col gap-2 border-t border-slate-800 pt-3">
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void run(actions.game.distributeRoles)}
          title={
            distributeRoles.length > 0
              ? `Required by ${distributeRoles.map((r) => r.name).join(', ')}`
              : undefined
          }
        >
          Show every player their character
        </Button>
        {ghostVoteRoles.length > 0 && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void run(actions.restoreGhostVotes)}
            title={ghostVoteRoles.map((r) => r.name).join(', ')}
          >
            Return all ghost votes
          </Button>
        )}
      </div>
    </section>
  );
}

/** The storyteller's checklist for the current night. */
export function NightOrderPanel({ state }: { state: RoomState }) {
  const { setup, game } = state;
  const [showAll, setShowAll] = useState(false);
  const [doneByNight, setDone] = useState<Record<number, string[]>>({});
  const roles = useMemo(() => roleIndex(setup), [setup]);
  const names = seatNames(state);
  if (!setup.script || game.phase !== 'night') return null;

  const kind = game.nightNumber === 1 ? 'firstNight' : 'otherNight';
  const tokenIds = setup.tokens.map((t) => t.id);
  const steps = nightSteps(setup.script.nightOrder, kind, setup.seats, tokenIds, {
    includeAll: showAll,
  });
  const done = new Set(doneByNight[game.nightNumber] ?? []);
  const toggle = (key: string) =>
    setDone((current) => {
      const list = new Set(current[game.nightNumber] ?? []);
      if (list.has(key)) list.delete(key);
      else list.add(key);
      return { ...current, [game.nightNumber]: [...list] };
    });

  return (
    <section className={panelClass} aria-label="Night order">
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-sm uppercase tracking-widest text-slate-400">
          {kind === 'firstNight' ? 'First night' : 'Other nights'}
        </h2>
        <label className="flex items-center gap-1 text-xs text-slate-400">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          All characters
        </label>
      </header>
      {steps.length === 0 ? (
        <p className="text-sm text-slate-500">Nobody wakes tonight.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {steps.map((step) => {
            const key = `${step.kind}:${step.id}`;
            const role = step.kind === 'role' ? roles.get(step.id) : undefined;
            const checked = done.has(key);
            const holders = step.seatIds.map((id) => names.get(id) ?? 'Unknown');
            const inactive =
              step.dead ||
              (step.kind === 'role' && holders.length === 0 && !tokenIds.includes(step.id));
            return (
              <li
                key={key}
                className={`flex gap-2 text-sm ${checked || inactive ? 'opacity-50' : ''}`}
              >
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={checked}
                  aria-label={`Done: ${step.name}`}
                  onChange={() => toggle(key)}
                />
                {role ? (
                  <Token role={role} size="xs" />
                ) : (
                  <span className="h-7 w-7 shrink-0 rounded-full border border-slate-600 bg-slate-800" />
                )}
                <div className="min-w-0">
                  <p className={`font-medium ${checked ? 'line-through' : ''}`}>
                    {step.name}
                    {holders.length > 0 && (
                      <span className="ml-1 font-normal text-slate-400">
                        ({holders.join(', ')}
                        {step.dead && ' · dead'})
                      </span>
                    )}
                  </p>
                  {step.reminder && (
                    <p className="text-slate-300">
                      <RichText text={step.reminder} />
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

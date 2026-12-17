import { useMemo } from 'react';
import {
  BAG_TEAMS,
  TOKEN_TEAMS,
  type BagTeam,
  type CatalogRoleView,
  type ResolvedRole,
  type RoleCatalogResponse,
  type RoomState,
} from '@townsquare/shared';
import { api } from '../lib/api.js';
import type { SetupActions } from '../lib/useRoomConnection.js';
import { TEAM_LABELS, teamColor } from './ScriptSheet.js';
import {
  Warnings,
  sectionHeading,
  useCatalog,
  useSetupRunner,
  type SetupResult,
} from './setupCommon.js';
import { Token } from './Token.js';
import { Button } from './ui.js';

export type { SetupResult } from './setupCommon.js';

export interface SetupPanelProps {
  state: RoomState;
  actions: Pick<SetupActions, 'reorderSeats' | 'setBag' | 'fillBag' | 'dealBag' | 'setTokens'>;
  /** Reports the result of an action (shows its error message, if any). */
  onResult: (res: SetupResult) => void;
  /** Opens the script dialog (offered while no script is loaded). */
  onChooseScript?: () => void;
  /** Injectable for tests. */
  loadCatalog?: () => Promise<RoleCatalogResponse>;
}

/** Storyteller controls for the bag, seating and fabled / loric before the game starts. */
export function SetupPanel({
  state,
  actions,
  onResult,
  onChooseScript,
  loadCatalog = api.getRoles,
}: SetupPanelProps) {
  const { setup } = state;
  const catalog = useCatalog(loadCatalog);
  const { busy, run } = useSetupRunner(onResult);
  const bag = useMemo(() => setup.storyteller?.bag ?? [], [setup.storyteller?.bag]);

  const names = new Map(state.participants.map((p) => [p.id, p.name]));
  const roleById = useMemo(
    () => new Map((setup.script?.roles ?? []).map((r) => [r.id, r])),
    [setup.script],
  );

  const bagRoles = useMemo(() => {
    const groups = new Map<BagTeam, ResolvedRole[]>(BAG_TEAMS.map((t) => [t, []]));
    for (const r of setup.script?.roles ?? []) groups.get(r.team as BagTeam)?.push(r);
    return [...groups].filter(([, roles]) => roles.length > 0);
  }, [setup.script]);

  const bagCounts = useMemo(() => {
    const perRole = new Map<string, number>();
    const perTeam: Record<BagTeam, number> = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
    for (const id of bag) {
      perRole.set(id, (perRole.get(id) ?? 0) + 1);
      const team = roleById.get(id)?.team as BagTeam | undefined;
      if (team && team in perTeam) perTeam[team] += 1;
    }
    return { perRole, perTeam };
  }, [bag, roleById]);

  // Travellers keep their character; everyone else draws from the bag.
  const players = setup.seats.filter(
    (s) => !s.roleId || roleById.get(s.roleId)?.team !== 'traveller',
  ).length;
  const dealt = setup.seats.some((s) => s.roleId);

  const tokenOptions = useMemo(() => {
    const options = new Map<string, { id: string; name: string }>();
    for (const r of setup.script?.roles ?? [])
      if (TOKEN_TEAMS.includes(r.team)) options.set(r.id, r);
    for (const r of catalog?.roles ?? ([] as CatalogRoleView[])) {
      if (TOKEN_TEAMS.includes(r.team) && !options.has(r.id)) options.set(r.id, r);
    }
    return [...options.values()];
  }, [setup.script, catalog]);
  const activeTokens = new Set(setup.tokens.map((t) => t.id));

  const move = (index: number, delta: number) => {
    const ids = setup.seats.map((s) => s.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    void run(() => actions.reorderSeats(ids));
  };

  const toggle = (id: string) =>
    void run(() =>
      actions.setBag(bagCounts.perRole.has(id) ? bag.filter((b) => b !== id) : [...bag, id]),
    );
  const addAnother = (id: string) => void run(() => actions.setBag([...bag, id]));

  const dist = setup.distribution;

  return (
    <section
      className="flex flex-col gap-6 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
      aria-label="Game setup"
      aria-busy={busy}
    >
      {!setup.script ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-slate-300">Load a script before you fill the bag.</p>
          {onChooseScript && <Button onClick={onChooseScript}>Choose script</Button>}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className={sectionHeading}>Bag</h3>
            <span className="text-sm text-slate-300" data-testid="bag-size">
              {bag.length} / {players} characters
            </span>
          </div>
          <p className="text-sm text-slate-400">
            Choose the characters for the bag. Dealing hands them out to the players at random;
            travellers keep their character.
          </p>
          {bagRoles.map(([team, roles]) => (
            <fieldset key={team} className="flex flex-col gap-1">
              <legend className={`mb-1 text-sm font-medium ${teamColor(team)}`}>
                {TEAM_LABELS[team]}{' '}
                <span className="text-slate-400" data-testid={`bag-count-${team}`}>
                  {bagCounts.perTeam[team]}
                  {dist ? ` / ${dist[team]}` : ''}
                </span>
              </legend>
              <ul className="flex flex-wrap gap-2">
                {roles.map((r) => {
                  const count = bagCounts.perRole.get(r.id) ?? 0;
                  return (
                    <li key={r.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-pressed={count > 0}
                        disabled={busy || r.source === 'placeholder'}
                        onClick={() => toggle(r.id)}
                        className={`flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-sm disabled:opacity-50 ${
                          count > 0
                            ? 'border-indigo-400 bg-indigo-500/20 text-slate-100'
                            : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-500'
                        }`}
                      >
                        <Token role={r} size="xs" />
                        {r.name}
                        {count > 1 && <span className="text-xs text-indigo-200">×{count}</span>}
                      </button>
                      {count > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => addAnother(r.id)}
                          aria-label={`Add another ${r.name}`}
                          className="rounded-full border border-slate-700 px-2 text-sm text-slate-300 hover:border-slate-500"
                        >
                          +
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={players === 0 || busy}
              onClick={() => void run(actions.fillBag)}
            >
              Random bag
            </Button>
            <Button
              variant="secondary"
              disabled={bag.length === 0 || busy}
              onClick={() => void run(() => actions.setBag([]))}
            >
              Clear bag
            </Button>
            <Button
              disabled={players === 0 || bag.length !== players || busy}
              onClick={() => void run(actions.dealBag)}
            >
              {dealt ? 'Deal again' : 'Deal characters'}
            </Button>
          </div>
          {dealt && (
            <p className="text-sm text-slate-400">
              Characters have been dealt. Dealing again replaces them; adjust single seats in the
              grimoire.
            </p>
          )}
        </div>
      )}

      <Warnings label="Setup warnings" items={setup.storyteller?.assignmentWarnings ?? []} />

      <div className="flex flex-col gap-2">
        <h3 className={sectionHeading}>Seating order</h3>
        {setup.seats.length === 0 ? (
          <p className="text-sm text-slate-400">Seats appear when players join.</p>
        ) : (
          <ol className="flex flex-col gap-1">
            {setup.seats.map((seat, index) => {
              const name = names.get(seat.playerId) ?? 'Unknown';
              const role = seat.roleId ? roleById.get(seat.roleId) : undefined;
              return (
                <li key={seat.id} className="flex flex-wrap items-center gap-2">
                  <span className="w-6 text-right text-sm text-slate-500">{index + 1}</span>
                  <span className="min-w-24 flex-1 truncate">{name}</span>
                  <span
                    className={`text-sm ${role ? teamColor(role.team) : 'text-slate-500'}`}
                    data-testid={`seat-role-${seat.id}`}
                  >
                    {role?.name ?? '—'}
                  </span>
                  <Button
                    variant="secondary"
                    className="px-2 py-1"
                    disabled={index === 0 || busy}
                    onClick={() => move(index, -1)}
                    aria-label={`Move ${name} up`}
                  >
                    ↑
                  </Button>
                  <Button
                    variant="secondary"
                    className="px-2 py-1"
                    disabled={index === setup.seats.length - 1 || busy}
                    onClick={() => move(index, 1)}
                    aria-label={`Move ${name} down`}
                  >
                    ↓
                  </Button>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {tokenOptions.length > 0 && (
        <fieldset className="flex flex-col gap-1">
          <legend className={`mb-1 ${sectionHeading}`}>Fabled & Loric</legend>
          {tokenOptions.map((t) => (
            <label key={t.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={activeTokens.has(t.id)}
                disabled={busy}
                onChange={(e) => {
                  const next = new Set(activeTokens);
                  if (e.target.checked) next.add(t.id);
                  else next.delete(t.id);
                  void run(() => actions.setTokens([...next]));
                }}
              />
              {t.name}
            </label>
          ))}
        </fieldset>
      )}
    </section>
  );
}

import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  SEAT_TEAMS,
  TOKEN_TEAMS,
  type AckResponse,
  type CatalogRoleView,
  type RoleCatalogResponse,
  type RoomState,
} from '@townsquare/shared';
import { api, fetchJson, parseJsonText } from '../lib/api.js';
import type { SetupActions } from '../lib/useRoomConnection.js';
import { TEAM_LABELS, groupByTeam } from './ScriptSheet.js';
import { Button } from './ui.js';

export type SetupResult = AckResponse | AckResponse<unknown[]>;

export interface SetupPanelProps {
  state: RoomState;
  actions: SetupActions;
  /** Reports the result of an action (shows its error message, if any). */
  onResult: (res: SetupResult) => void;
  /** Injectable for tests. */
  loadCatalog?: () => Promise<RoleCatalogResponse>;
}

const inputClass =
  'rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-indigo-400';

const readFile = (file: File) => file.text().then(parseJsonText);

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const fail = (message: string): SetupResult => ({
  ok: false,
  error: { code: 'VALIDATION_ERROR', message },
});

/** Storyteller controls for the script, role libraries, seating and characters. */
export function SetupPanel({
  state,
  actions,
  onResult,
  loadCatalog = api.getRoles,
}: SetupPanelProps) {
  const { setup } = state;
  const [catalog, setCatalog] = useState<RoleCatalogResponse>();
  const [edition, setEdition] = useState('');
  const [pasted, setPasted] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadCatalog().then(
      (c) => {
        if (cancelled) return;
        setCatalog(c);
        setEdition((e) => e || c.editions[0]?.id || '');
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [loadCatalog]);

  const run = async (action: () => Promise<SetupResult>) => {
    setBusy(true);
    try {
      onResult(await action());
    } catch (err) {
      onResult(fail(err instanceof Error ? err.message : 'Something went wrong'));
    } finally {
      setBusy(false);
    }
  };

  const onFile =
    (load: (json: unknown) => Promise<AckResponse>) => (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) void run(async () => load(await readFile(file)));
    };

  const names = new Map(state.participants.map((p) => [p.id, p.name]));
  const seatRoles = useMemo(
    () => groupByTeam((setup.script?.roles ?? []).filter((r) => SEAT_TEAMS.includes(r.team))),
    [setup.script],
  );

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

  const exportAs = (mode: 'original' | 'full') =>
    run(async () => {
      const res = await actions.exportScript({ mode });
      if (res.ok) {
        const base = (setup.script?.meta.name ?? 'script').replace(/[^\w-]+/g, '_');
        download(`${base}${mode === 'full' ? '.full' : ''}.json`, res.data);
      }
      return res;
    });

  const st = setup.storyteller;
  const warnings = [...(st?.scriptWarnings ?? []), ...(st?.assignmentWarnings ?? [])];

  return (
    <section
      className="flex flex-col gap-6 rounded-xl border border-slate-800 bg-slate-900/60 p-6"
      aria-label="Game setup"
      aria-busy={busy}
    >
      <h2 className="text-xl font-semibold">Game setup</h2>

      <div className="flex flex-col gap-3">
        <h3 className="text-sm uppercase tracking-wider text-slate-400">Script</h3>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-slate-300">Edition</span>
            <select
              className={inputClass}
              value={edition}
              onChange={(e) => setEdition(e.target.value)}
              aria-label="Edition"
            >
              {catalog?.editions.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
          <Button
            disabled={!edition || busy}
            onClick={() => void run(() => actions.loadEdition(edition))}
          >
            Load edition
          </Button>
          <label className="cursor-pointer rounded-md bg-slate-800 px-4 py-2 text-sm hover:bg-slate-700">
            Upload script JSON
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={onFile(actions.loadScript)}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            className={`${inputClass} min-w-0 flex-1`}
            placeholder="https://… script JSON URL"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="Script URL"
          />
          <Button
            variant="secondary"
            disabled={!url || busy}
            onClick={() => void run(async () => actions.loadScript(await fetchJson(url)))}
          >
            Load URL
          </Button>
        </div>
        <textarea
          className={`${inputClass} h-20 font-mono`}
          placeholder='Paste script JSON, e.g. [{"id":"_meta","name":"My script"}, "…"]'
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          aria-label="Script JSON"
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={!pasted.trim() || busy}
            onClick={() => void run(async () => actions.loadScript(parseJsonText(pasted)))}
          >
            Load pasted script
          </Button>
          {setup.script && (
            <>
              <Button variant="secondary" onClick={() => void exportAs('original')}>
                Export script
              </Button>
              <Button variant="secondary" onClick={() => void exportAs('full')}>
                Export with full definitions
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-sm uppercase tracking-wider text-slate-400">Room role library</h3>
        <p className="text-sm text-slate-400">
          {st?.roomLibrary
            ? `${st.roomLibrary.name} (${st.roomLibrary.roleCount} characters)`
            : 'Optional: upload character definitions that only apply to this room.'}
        </p>
        <div className="flex gap-2">
          <label className="cursor-pointer rounded-md bg-slate-800 px-4 py-2 text-sm hover:bg-slate-700">
            Upload library JSON
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={onFile(actions.setRoomLibrary)}
            />
          </label>
          {st?.roomLibrary && (
            <Button variant="danger" onClick={() => void run(() => actions.setRoomLibrary(null))}>
              Remove
            </Button>
          )}
        </div>
      </div>

      {warnings.length > 0 && (
        <ul
          className="list-disc rounded-md bg-amber-500/10 py-2 pl-8 pr-4 text-sm text-amber-200"
          aria-label="Setup warnings"
        >
          {warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm uppercase tracking-wider text-slate-400">Seats</h3>
          {setup.distribution && (
            <span className="text-sm text-slate-400" data-testid="distribution">
              {setup.distribution.townsfolk} townsfolk · {setup.distribution.outsider} outsiders ·{' '}
              {setup.distribution.minion} minions · {setup.distribution.demon} demons
            </span>
          )}
        </div>
        {setup.seats.length === 0 ? (
          <p className="text-sm text-slate-400">Seats appear when players join.</p>
        ) : (
          <ol className="flex flex-col gap-1">
            {setup.seats.map((seat, index) => {
              const name = names.get(seat.playerId) ?? 'Unknown';
              return (
                <li key={seat.id} className="flex flex-wrap items-center gap-2">
                  <span className="w-6 text-right text-sm text-slate-500">{index + 1}</span>
                  <span className="min-w-24 flex-1 truncate">{name}</span>
                  <select
                    className={inputClass}
                    value={seat.roleId ?? ''}
                    disabled={!setup.script || busy}
                    onChange={(e) =>
                      void run(() => actions.assignRole(seat.id, e.target.value || null))
                    }
                    aria-label={`Character for ${name}`}
                  >
                    <option value="">— no character —</option>
                    {seatRoles.map(([team, roles]) => (
                      <optgroup key={team} label={TEAM_LABELS[team]}>
                        {roles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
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
        <div>
          <Button
            disabled={!setup.script || setup.seats.length === 0 || busy}
            onClick={() => void run(actions.randomize)}
          >
            Randomise characters
          </Button>
        </div>
      </div>

      {tokenOptions.length > 0 && (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm uppercase tracking-wider text-slate-400">
            Fabled & Loric
          </legend>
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

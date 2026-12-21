import { useMemo, useState } from 'react';
import {
  REMINDER_TEXT_MAX_LENGTH,
  SEAT_TEAMS,
  reminderOptions,
  type AckResponse,
  type Alignment,
  type RoomState,
} from '@townsquare/shared';
import type { GrimoireActions, SetupActions } from '../lib/useRoomConnection.js';
import { RichText } from './RichText.js';
import { TEAM_LABELS, groupByTeam } from './ScriptSheet.js';
import { Token } from './Token.js';
import { roleIndex } from './TownSquare.js';
import { Button } from './ui.js';

const inputClass =
  'rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-indigo-400';

const CUSTOM = '__custom__';
const optionKey = (o: { roleId: string; text: string }) => `${o.roleId}|${o.text}`;

export interface SeatEditorProps {
  state: RoomState;
  seatId: string;
  actions: { grimoire: GrimoireActions; assignRole: SetupActions['assignRole'] };
  onResult: (res: AckResponse) => void;
}

/** Storyteller grimoire controls for one seat. */
export function SeatEditor({ state, seatId, actions, onResult }: SeatEditorProps) {
  const { setup } = state;
  const seat = setup.seats.find((s) => s.id === seatId);
  const roles = useMemo(() => roleIndex(setup), [setup]);
  const [reminder, setReminder] = useState('');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);

  const seatRoles = useMemo(
    () => groupByTeam((setup.script?.roles ?? []).filter((r) => SEAT_TEAMS.includes(r.team))),
    [setup.script],
  );

  const options = useMemo(() => {
    const inPlay = new Set<string>(setup.tokens.map((t) => t.id));
    for (const s of setup.seats) if (s.roleId) inPlay.add(s.roleId);
    return reminderOptions([...roles.values()], inPlay);
  }, [roles, setup.seats, setup.tokens]);

  if (!seat) return null;
  const name = state.participants.find((p) => p.id === seat.playerId)?.name ?? 'Unknown';
  const role = seat.roleId ? roles.get(seat.roleId) : undefined;
  const { grimoire } = actions;

  const run = async (action: () => Promise<AckResponse>) => {
    setBusy(true);
    try {
      onResult(await action());
    } finally {
      setBusy(false);
    }
  };

  const addReminder = () => {
    if (reminder === CUSTOM) {
      const text = custom.trim();
      if (!text) return;
      void run(() => grimoire.addReminder(seat.id, null, text)).then(() => setCustom(''));
      return;
    }
    const option = options.find((o) => optionKey(o) === reminder);
    if (option) void run(() => grimoire.addReminder(seat.id, option.roleId, option.text));
  };

  const optionLabel = (roleId: string, text: string) =>
    `${roles.get(roleId)?.name ?? roleId}: ${text}`;

  return (
    <section
      className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
      aria-label={`Grimoire: ${name}`}
      aria-busy={busy}
    >
      <header className="flex items-center gap-3">
        <Token role={role} alignment={seat.alignment} dead={!seat.alive} />
        <div className="min-w-0">
          <h3 className="truncate text-lg font-semibold">{name}</h3>
          <p className="text-sm text-slate-400">
            {role ? role.name : 'No character'}
            {!seat.alive && ' · dead'}
            {seat.diesAtDawn && ' · dies at dawn'}
          </p>
        </div>
      </header>
      {role?.ability && (
        <p className="text-sm text-slate-300">
          <RichText text={role.ability} />
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className="col-span-2 flex flex-col gap-1 text-sm">
          <span className="text-slate-300">Character</span>
          <select
            className={inputClass}
            value={seat.roleId ?? ''}
            aria-label="Character"
            disabled={!setup.script || busy}
            onChange={(e) => void run(() => actions.assignRole(seat.id, e.target.value || null))}
          >
            <option value="">— no character —</option>
            {seatRoles.map(([team, list]) => (
              <optgroup key={team} label={TEAM_LABELS[team]}>
                {list.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-slate-300">Alignment</span>
          <select
            className={inputClass}
            value={seat.alignment ?? ''}
            aria-label="Alignment"
            disabled={busy}
            onChange={(e) =>
              void run(() =>
                grimoire.setAlignment(seat.id, (e.target.value || null) as Alignment | null),
              )
            }
          >
            <option value="">{role?.team === 'traveller' ? 'Unaligned' : 'Team default'}</option>
            <option value="good">Good</option>
            <option value="evil">Evil</option>
          </select>
        </label>
        <div className="flex items-end">
          <Button
            className="w-full"
            variant={seat.alive ? 'danger' : 'secondary'}
            disabled={busy}
            onClick={() => void run(() => grimoire.setAlive(seat.id, !seat.alive))}
          >
            {seat.alive ? 'Kill' : 'Revive'}
          </Button>
        </div>
      </div>

      <div className="flex gap-4 text-sm">
        {(['drunk', 'poisoned'] as const).map((status) => (
          <label key={status} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={seat[status] ?? false}
              disabled={busy}
              onChange={(e) =>
                void run(() => grimoire.setStatus(seat.id, { [status]: e.target.checked }))
              }
            />
            {status === 'drunk' ? 'Drunk' : 'Poisoned'}
          </label>
        ))}
        {state.game.phase === 'night' && seat.alive && (
          <label
            className="flex items-center gap-2"
            title="Only you see this; the player dies when the day begins"
          >
            <input
              type="checkbox"
              checked={seat.diesAtDawn ?? false}
              disabled={busy}
              onChange={(e) => void run(() => grimoire.setPendingDeath(seat.id, e.target.checked))}
            />
            Dies at dawn
          </label>
        )}
        {!seat.alive && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={seat.ghostVoteUsed}
              disabled={busy}
              onChange={(e) => void run(() => grimoire.setGhostVote(seat.id, e.target.checked))}
            />
            Ghost vote used
          </label>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h4 className="text-sm uppercase tracking-wider text-slate-400">Reminders</h4>
        {seat.reminders.length === 0 ? (
          <p className="text-sm text-slate-500">No reminders.</p>
        ) : (
          <ul className="flex flex-wrap gap-1">
            {seat.reminders.map((r) => (
              <li
                key={r.id}
                className="flex items-center gap-1 rounded-full bg-slate-800 py-0.5 pl-1 pr-2 text-xs"
              >
                <Token role={r.roleId ? roles.get(r.roleId) : undefined} size="xs" />
                <span>{r.roleId ? optionLabel(r.roleId, r.text) : r.text}</span>
                <button
                  type="button"
                  className="ml-1 text-slate-400 hover:text-red-300"
                  aria-label={`Remove reminder ${r.text}`}
                  disabled={busy}
                  onClick={() => void run(() => grimoire.removeReminder(seat.id, r.id))}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <select
            className={`${inputClass} min-w-0 flex-1`}
            value={reminder}
            onChange={(e) => setReminder(e.target.value)}
            aria-label="Reminder token"
          >
            <option value="">Choose a reminder…</option>
            {(['In play', 'Global'] as const).map((group) => {
              const list = options.filter((o) => o.global === (group === 'Global'));
              return (
                list.length > 0 && (
                  <optgroup key={group} label={group}>
                    {list.map((o) => (
                      <option key={optionKey(o)} value={optionKey(o)}>
                        {optionLabel(o.roleId, o.text)}
                      </option>
                    ))}
                  </optgroup>
                )
              );
            })}
            <option value={CUSTOM}>Custom note…</option>
          </select>
          {reminder === CUSTOM && (
            <input
              className={`${inputClass} min-w-0 flex-1`}
              value={custom}
              maxLength={REMINDER_TEXT_MAX_LENGTH}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="Note"
              aria-label="Custom reminder"
            />
          )}
          <Button
            variant="secondary"
            disabled={!reminder || busy || (reminder === CUSTOM && !custom.trim())}
            onClick={addReminder}
          >
            Add
          </Button>
        </div>
      </div>
    </section>
  );
}

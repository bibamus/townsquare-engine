import { useMemo, useState } from 'react';
import {
  REMINDER_TEXT_MAX_LENGTH,
  SEAT_TEAMS,
  reminderOptions,
  type AckResponse,
  type RoomState,
} from '@townsquare/shared';
import type { NoteActions } from '../lib/useRoomConnection.js';
import { TEAM_LABELS, groupByTeam } from './ScriptSheet.js';
import { Token } from './Token.js';
import { roleIndex } from './TownSquare.js';
import { Button } from './ui.js';

const inputClass =
  'rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-indigo-400';

const CUSTOM = '__custom__';
const optionKey = (o: { roleId: string; text: string }) => `${o.roleId}|${o.text}`;

export interface SeatNotesProps {
  state: RoomState;
  seatId: string;
  actions: NoteActions;
  onResult: (res: AckResponse) => void;
}

/** A player's private notes about one seat: the suspected character and own reminders. */
export function SeatNotes({ state, seatId, actions, onResult }: SeatNotesProps) {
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
  // Players do not know what is in play, so every character's reminders are offered.
  const options = useMemo(
    () => reminderOptions([...roles.values()], new Set(roles.keys())),
    [roles],
  );

  if (!seat) return null;
  const note = seat.note ?? { reminders: [] };
  const guess = note.roleId ? roles.get(note.roleId) : undefined;

  const run = async (action: () => Promise<AckResponse>) => {
    setBusy(true);
    try {
      const res = await action();
      onResult(res);
      return res.ok;
    } finally {
      setBusy(false);
    }
  };

  const addReminder = async () => {
    if (reminder === CUSTOM) {
      const text = custom.trim();
      if (text && (await run(() => actions.addReminder(seat.id, null, text)))) setCustom('');
      return;
    }
    const option = options.find((o) => optionKey(o) === reminder);
    if (option) await run(() => actions.addReminder(seat.id, option.roleId, option.text));
  };

  const optionLabel = (roleId: string, text: string) =>
    `${roles.get(roleId)?.name ?? roleId}: ${text}`;

  return (
    <section className="flex flex-col gap-4" aria-busy={busy}>
      <p className="text-sm text-slate-400">Only you can see your notes.</p>
      {seat.roleId === undefined && (
        <div className="flex items-center gap-3">
          <Token role={guess} size="md" dashed />
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
            <span className="text-slate-300">Suspected character</span>
            <select
              className={inputClass}
              value={note.roleId ?? ''}
              aria-label="Suspected character"
              disabled={!setup.script || busy}
              onChange={(e) => void run(() => actions.setRole(seat.id, e.target.value || null))}
            >
              <option value="">— unknown —</option>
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
        </div>
      )}

      <div className="flex flex-col gap-2">
        <h4 className="text-sm uppercase tracking-wider text-slate-400">Your reminders</h4>
        {note.reminders.length === 0 ? (
          <p className="text-sm text-slate-500">No reminders.</p>
        ) : (
          <ul className="flex flex-wrap gap-1">
            {note.reminders.map((r) => (
              <li
                key={r.id}
                className="flex items-center gap-1 rounded-full border border-dashed border-slate-500 py-0.5 pl-1 pr-2 text-xs"
              >
                <Token role={r.roleId ? roles.get(r.roleId) : undefined} size="xs" dashed />
                <span>{r.roleId ? optionLabel(r.roleId, r.text) : r.text}</span>
                <button
                  type="button"
                  className="ml-1 text-slate-400 hover:text-red-300"
                  aria-label={`Remove note ${r.text}`}
                  disabled={busy}
                  onClick={() => void run(() => actions.removeReminder(seat.id, r.id))}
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
            aria-label="Note"
          >
            <option value="">Choose a reminder…</option>
            {options.map((o) => (
              <option key={optionKey(o)} value={optionKey(o)}>
                {optionLabel(o.roleId, o.text)}
              </option>
            ))}
            <option value={CUSTOM}>Own words…</option>
          </select>
          {reminder === CUSTOM && (
            <input
              className={`${inputClass} min-w-0 flex-1`}
              value={custom}
              maxLength={REMINDER_TEXT_MAX_LENGTH}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="Note"
              aria-label="Note text"
            />
          )}
          <Button
            variant="secondary"
            disabled={!reminder || busy || (reminder === CUSTOM && !custom.trim())}
            onClick={() => void addReminder()}
          >
            Add
          </Button>
        </div>
      </div>
    </section>
  );
}

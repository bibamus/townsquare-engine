import { useMemo, useState } from 'react';
import {
  INFO_TEXT_MAX_LENGTH,
  type AckResponse,
  type Alignment,
  type GrimoireSnapshot,
  type InfoKind,
  type InfoMessage,
  type ResolvedRole,
  type RoomState,
} from '@townsquare/shared';
import { phaseLabel, rolesInPlay, rolesWithSpecial, seatNames } from '../lib/game.js';
import { inputClass, panelClass, useAction } from '../lib/useAction.js';
import type { GameActions } from '../lib/useRoomConnection.js';
import { TEAM_LABELS, groupByTeam } from './ScriptSheet.js';
import { Token } from './Token.js';
import { roleIndex } from './TownSquare.js';
import { Button } from './ui.js';

const KIND_LABELS: Record<InfoKind, string> = {
  text: 'Message',
  role: 'Show a character',
  card: 'Show a card',
  grimoire: 'Show the grimoire',
};

export interface InfoComposerProps {
  state: RoomState;
  sendInfo: GameActions['sendInfo'];
  onResult: (res: AckResponse) => void;
}

/** Storyteller: send private information to players. */
export function InfoComposer({ state, sendInfo, onResult }: InfoComposerProps) {
  const { setup } = state;
  const { busy, run } = useAction(onResult);
  const names = seatNames(state);
  const roles = useMemo(() => roleIndex(setup), [setup]);
  const inPlay = useMemo(() => rolesInPlay(state), [state]);
  const cards = rolesWithSpecial(inPlay, 'signal', 'card');
  const grimoireRoles = rolesWithSpecial(inPlay, 'signal', 'grimoire');
  const allRoles = useMemo(() => groupByTeam([...roles.values()]), [roles]);

  const [recipient, setRecipient] = useState('');
  const [kind, setKind] = useState<InfoKind>('text');
  const [text, setText] = useState('');
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [alignment, setAlignment] = useState<Alignment | ''>('');
  const [pointed, setPointed] = useState<string[]>([]);

  const recipientSeat = setup.seats.find((s) => s.playerId === recipient);
  const valid =
    recipientSeat !== undefined &&
    (kind === 'text'
      ? text.trim() !== ''
      : kind === 'role'
        ? roleIds.length > 0
        : kind === 'card'
          ? text.trim() !== '' || roleIds.length > 0
          : true);

  const send = async () => {
    if (!recipientSeat) return;
    const res = await run(() =>
      sendInfo({
        playerIds: [recipientSeat.playerId],
        kind,
        ...(kind !== 'grimoire' && text.trim() && { text: text.trim() }),
        ...(kind !== 'grimoire' && kind !== 'text' && roleIds.length > 0 && { roleIds }),
        ...(kind === 'role' && alignment && { alignment }),
        ...(kind !== 'grimoire' && pointed.length > 0 && { seatIds: pointed }),
      }),
    );
    if (res.ok) {
      setText('');
      setRoleIds([]);
      setAlignment('');
      setPointed([]);
    }
  };

  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  return (
    <section className={panelClass} aria-label="Send information" aria-busy={busy}>
      <h2 className="text-sm uppercase tracking-widest text-slate-400">Send information</h2>
      <div className="grid grid-cols-2 gap-2">
        <select
          className={inputClass}
          aria-label="Recipient"
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
        >
          <option value="">To…</option>
          {setup.seats.map((s) => (
            <option key={s.id} value={s.playerId}>
              {names.get(s.id)}
            </option>
          ))}
        </select>
        <select
          className={inputClass}
          aria-label="Kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as InfoKind)}
        >
          {(Object.keys(KIND_LABELS) as InfoKind[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABELS[k]}
            </option>
          ))}
        </select>
      </div>

      {kind === 'card' && cards.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {cards.flatMap((role) =>
            (role.special ?? [])
              .filter((s) => s.type === 'signal' && s.name === 'card' && s.value !== undefined)
              .map((s) => (
                <button
                  key={`${role.id}:${s.value}`}
                  type="button"
                  className="rounded-full bg-slate-800 px-2 py-0.5 text-xs hover:bg-slate-700"
                  title={role.name}
                  onClick={() => setText(String(s.value))}
                >
                  {String(s.value)}
                </button>
              )),
          )}
        </div>
      )}

      {kind === 'grimoire' ? (
        <p className="text-sm text-slate-400">
          Sends a snapshot of the whole grimoire
          {grimoireRoles.length > 0 && ` (${grimoireRoles.map((r) => r.name).join(', ')})`}.
        </p>
      ) : (
        <>
          <textarea
            className={`${inputClass} min-h-16`}
            aria-label="Text"
            placeholder={
              kind === 'card' ? 'Card title, e.g. “This character selected you”' : 'Text'
            }
            maxLength={INFO_TEXT_MAX_LENGTH}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {kind !== 'text' && (
            <div className="flex flex-col gap-2">
              <div className="flex gap-2">
                <select
                  className={`${inputClass} min-w-0 flex-1`}
                  aria-label="Add character"
                  value=""
                  onChange={(e) =>
                    e.target.value && setRoleIds((ids) => toggle(ids, e.target.value))
                  }
                >
                  <option value="">Add a character…</option>
                  {allRoles.map(([team, list]) => (
                    <optgroup key={team} label={TEAM_LABELS[team]}>
                      {list.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                {kind === 'role' && (
                  <select
                    className={inputClass}
                    aria-label="Shown alignment"
                    value={alignment}
                    onChange={(e) => setAlignment(e.target.value as Alignment | '')}
                  >
                    <option value="">Alignment…</option>
                    <option value="good">Good</option>
                    <option value="evil">Evil</option>
                  </select>
                )}
              </div>
              {roleIds.length > 0 && (
                <ul className="flex flex-wrap gap-1">
                  {roleIds.map((id) => (
                    <li key={id}>
                      <button
                        type="button"
                        className="flex items-center gap-1 rounded-full bg-slate-800 py-0.5 pl-1 pr-2 text-xs"
                        aria-label={`Remove ${roles.get(id)?.name ?? id}`}
                        onClick={() => setRoleIds((ids) => toggle(ids, id))}
                      >
                        <Token role={roles.get(id)} size="xs" />
                        {roles.get(id)?.name ?? id} ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <fieldset className="flex flex-wrap gap-1">
            <legend className="mb-1 text-xs text-slate-400">Point at players</legend>
            {setup.seats.map((s) => (
              <label
                key={s.id}
                className={`cursor-pointer rounded-full px-2 py-0.5 text-xs ${pointed.includes(s.id) ? 'bg-indigo-500/40 text-indigo-50' : 'bg-slate-800 text-slate-300'}`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={pointed.includes(s.id)}
                  onChange={() => setPointed((ids) => toggle(ids, s.id))}
                />
                {names.get(s.id)}
              </label>
            ))}
          </fieldset>
        </>
      )}
      <Button disabled={busy || !valid} onClick={() => void send()}>
        Send
      </Button>
      <SentLog state={state} />
    </section>
  );
}

function SentLog({ state }: { state: RoomState }) {
  const players = new Map(state.participants.map((p) => [p.id, p.name]));
  const recent = state.game.info.slice(-5).reverse();
  if (recent.length === 0) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-slate-400">Sent ({state.game.info.length})</summary>
      <ul className="mt-2 flex flex-col gap-2">
        {recent.map((m) => (
          <li key={m.id} className="rounded-md bg-slate-950/60 p-2">
            <p className="text-xs text-slate-500">To {players.get(m.playerId) ?? 'Unknown'}</p>
            <InfoMessageView message={m} state={state} />
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Player: private information received from the storyteller, newest first. */
export function InfoInbox({ state }: { state: RoomState }) {
  const messages = [...state.game.info].reverse();
  if (messages.length === 0) return null;
  return (
    <section className={panelClass} aria-label="From the storyteller">
      <h2 className="text-sm uppercase tracking-widest text-slate-400">From the storyteller</h2>
      <ul className="flex flex-col gap-3">
        {messages.map((m, i) => (
          <li
            key={m.id}
            className={`rounded-md p-3 ${i === 0 ? 'bg-indigo-500/10 ring-1 ring-indigo-400/40' : 'bg-slate-950/60'}`}
          >
            <p className="mb-1 text-xs text-slate-500">
              {phaseLabel({
                ...state.game,
                phase: m.phase,
                nightNumber: m.round,
                dayNumber: m.round,
              })}
            </p>
            <InfoMessageView message={m} state={state} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function InfoMessageView({ message, state }: { message: InfoMessage; state: RoomState }) {
  const roles = roleIndex(state.setup);
  const names = seatNames(state);
  const shown = (message.roleIds ?? []).map((id) => ({ id, role: roles.get(id) }));
  const isCard = message.kind === 'card';

  return (
    <div className="flex flex-col gap-2 text-sm">
      {message.text && (
        <p className={isCard ? 'text-base font-semibold text-amber-100' : 'text-slate-100'}>
          {message.text}
        </p>
      )}
      {shown.length > 0 && (
        <ul className="flex flex-wrap gap-3">
          {shown.map(({ id, role }) => (
            <li key={id} className="flex flex-col items-center gap-1">
              <Token role={role} alignment={message.alignment} />
              <span className="text-xs">{role?.name ?? id}</span>
            </li>
          ))}
        </ul>
      )}
      {message.alignment && (
        <p className={message.alignment === 'evil' ? 'text-red-300' : 'text-sky-300'}>
          {message.alignment === 'evil' ? 'Evil' : 'Good'}
        </p>
      )}
      {message.seatIds && message.seatIds.length > 0 && (
        <p className="text-slate-300">
          👉 {message.seatIds.map((id) => names.get(id) ?? 'Unknown').join(', ')}
        </p>
      )}
      {message.grimoire && (
        <GrimoireSnapshotView snapshot={message.grimoire} roles={roles} names={names} />
      )}
    </div>
  );
}

function GrimoireSnapshotView({
  snapshot,
  roles,
  names,
}: {
  snapshot: GrimoireSnapshot;
  roles: Map<string, ResolvedRole>;
  names: Map<string, string>;
}) {
  const { seats, tokenIds } = snapshot;
  return (
    <div className="flex flex-col gap-1" aria-label="Grimoire snapshot">
      <p className="font-semibold text-amber-100">The grimoire</p>
      <ul className="flex flex-col gap-1">
        {seats.map((seat) => {
          const role = seat.roleId ? roles.get(seat.roleId) : undefined;
          const marks = [
            !seat.alive && 'dead',
            seat.drunk && 'drunk',
            seat.poisoned && 'poisoned',
          ].filter(Boolean);
          return (
            <li key={seat.id} className="flex items-center gap-2">
              <Token role={role} alignment={seat.alignment} size="xs" dead={!seat.alive} />
              <span className="font-medium">{names.get(seat.id) ?? 'Former player'}</span>
              <span className="text-slate-400">{role?.name ?? 'No character'}</span>
              {marks.length > 0 && (
                <span className="text-xs text-slate-500">({marks.join(', ')})</span>
              )}
              {seat.reminders.length > 0 && (
                <span className="text-xs text-slate-400">
                  {seat.reminders.map((r) => r.text).join(', ')}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {tokenIds.length > 0 && (
        <p className="text-xs text-slate-400">
          Also in play: {tokenIds.map((id) => roles.get(id)?.name ?? id).join(', ')}
        </p>
      )}
    </div>
  );
}

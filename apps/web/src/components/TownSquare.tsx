import {
  SQUARE_CHANNEL_ID,
  type AckResponse,
  type ResolvedRole,
  type RoomState,
  type SeatView,
  type SetupView,
} from '@townsquare/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { clockSeat, openNomination, phaseLabel, winnerLabel } from '../lib/game.js';
import { safeImageUrl } from '../lib/url.js';
import { Hand, MicOff, PhoneCall, Skull } from 'lucide-react';
import { Token } from './Token.js';
import { VoteOverlay } from './VoteOverlay.js';

/** Characters on the script plus fabled / loric in play, by ID. */
export function roleIndex(setup: SetupView): Map<string, ResolvedRole> {
  const roles = new Map<string, ResolvedRole>();
  for (const role of setup.script?.roles ?? []) roles.set(role.id, role);
  for (const role of setup.tokens) if (!roles.has(role.id)) roles.set(role.id, role);
  return roles;
}

export interface TownSquareProps {
  state: RoomState;
  selfId: string;
  /** Storyteller: the seat being edited. */
  selectedSeatId?: string;
  onSelectSeat?: (seatId: string) => void;
  /** Actions offered when clicking a seat (used when onSelectSeat is not set). */
  seatMenu?: (seat: SeatView) => SeatMenuItem[];
  /** Participants currently speaking in voice. */
  speakingIds?: readonly string[];
  /** Camera video shown above a player's seat, if any. */
  seatVideo?: (playerId: string) => ReactNode;
  /** Players: raise or lower their hand from the vote overlay. */
  onSetHand?: (raised: boolean) => Promise<AckResponse>;
  onResult?: (res: AckResponse) => void;
  /** Scale to the parent's width instead of capping at a reading width. */
  fill?: boolean;
}

export interface SeatMenuItem {
  label: string;
  onClick?: () => void;
  /** Shown instead of an action, e.g. why it is not possible right now. */
  disabled?: boolean;
}

const MAX_VISIBLE_REMINDERS = 6;

/** The equivalent of `target` (mod 2π) closest to `previous`, so a rotation never takes the long way round. */
export function nearestAngle(target: number, previous: number): number {
  const turn = 2 * Math.PI;
  return target + turn * Math.round((previous - target) / turn);
}

/** Keeps a rotation continuous across the 0 / 2π boundary for CSS transitions. */
function useContinuousAngle(target: number | undefined): number {
  const [angle, setAngle] = useState(target ?? 0);
  const next = target === undefined ? angle : nearestAngle(target, angle);
  if (next !== angle) setAngle(next);
  return next;
}

/** An arrow from the board centre towards a seat: small for the nominator, big for the running clock hand. */
function ClockArrow({
  testId,
  length,
  angle,
  size,
}: {
  testId: string;
  length: number;
  angle: number;
  size: 'small' | 'big';
}) {
  const big = size === 'big';
  return (
    <div
      data-testid={testId}
      aria-hidden
      className="pointer-events-none absolute left-1/2 top-1/2 flex origin-left -translate-y-1/2 items-center motion-safe:transition-transform motion-safe:duration-500"
      style={{ width: `${length}%`, transform: `rotate(${angle}rad)` }}
    >
      <span
        className={`flex-1 rounded-full bg-gradient-to-r ${big ? 'h-1.5 from-amber-300/20 to-amber-300' : 'h-1 from-sky-300/20 to-sky-300'}`}
      />
      <span
        className={`h-0 w-0 border-y-transparent ${big ? 'border-y-[9px] border-l-[16px] border-l-amber-300' : 'border-y-[6px] border-l-[10px] border-l-sky-300'}`}
      />
    </div>
  );
}

/** Width of a seat card in % of the board, so seats grow with the board and shrink with the count. */
function seatWidth(seats: number): number {
  if (seats <= 7) return 16;
  if (seats <= 10) return 15;
  if (seats <= 12) return 14;
  if (seats <= 15) return 12;
  if (seats <= 18) return 10.5;
  return 9;
}

/** Board-relative geometry (in %) shared by the seats, their reminders and the clock hand. */
interface SeatLayout {
  /** Card width. */
  width: number;
  /** Distance of the card centres from the board centre. */
  radius: number;
  /** Distance of the inner edge of the cards from the board centre. */
  inner: number;
  /** Character token diameter; tokens sit between the cards and the board centre. */
  token: number;
}

function seatLayout(seats: number): SeatLayout {
  const width = seatWidth(seats);
  // A card is about 1.4 times as high as it is wide; keep the outermost ones on the board.
  const halfHeight = width * 0.7;
  const radius = Math.min(40, 49 - halfHeight);
  return { width, radius, inner: radius - halfHeight, token: width * 0.65 };
}

/** Players around a circle with their (visible) tokens, life state and reminders. */
export function TownSquare({
  state,
  selfId,
  selectedSeatId,
  onSelectSeat,
  seatMenu,
  speakingIds = [],
  seatVideo,
  onSetHand,
  onResult,
  fill = false,
}: TownSquareProps) {
  const { setup, game } = state;
  const roles = roleIndex(setup);
  const nomination = openNomination(game) ?? game.nominations[game.nominations.length - 1];
  const pointer = clockSeat(nomination);
  const names = new Map(state.participants.map((p) => [p.id, p.name]));
  const count = setup.seats.length;
  const alive = setup.seats.filter((s) => s.alive).length;
  const layout = seatLayout(count);
  const speaking = new Set(speakingIds);
  const voiceMuted = new Set(state.voice.mutedIds);
  const away = new Set(
    state.voice.channels.filter((c) => c.id !== SQUARE_CHANNEL_ID).flatMap((c) => c.memberIds),
  );
  const seatAngle = (index: number) => (2 * Math.PI * index) / Math.max(count, 1) - Math.PI / 2;
  const showVote = game.phase === 'day' && nomination !== undefined;
  const seatIndex = (seatId: string | undefined) =>
    seatId ? setup.seats.findIndex((s) => s.id === seatId) : -1;
  // Before the vote starts the big hand rests on the nominee; the count starts right after them.
  const pointerIndex =
    nomination?.status === 'closed' ? -1 : seatIndex(pointer ?? nomination?.nomineeSeatId);
  const nominatorIndex = seatIndex(nomination?.nominatorSeatId);
  const handAngle = useContinuousAngle(pointerIndex >= 0 ? seatAngle(pointerIndex) : undefined);
  const nominatorAngle = useContinuousAngle(
    nominatorIndex >= 0 ? seatAngle(nominatorIndex) : undefined,
  );
  const handLength = layout.inner - layout.token - 2;
  const logo = safeImageUrl(setup.script?.meta.logo);
  const [menuSeatId, setMenuSeatId] = useState<string>();
  useEffect(() => {
    if (!menuSeatId) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setMenuSeatId(undefined);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuSeatId]);

  return (
    <section aria-label="Town square" className="w-full">
      <div
        className={`@container relative mx-auto aspect-square w-full ${fill ? '' : 'max-w-[40rem]'}`}
      >
        {showVote && nominatorIndex >= 0 && (
          <ClockArrow
            testId="nominator-hand"
            length={handLength * 0.55}
            angle={nominatorAngle}
            size="small"
          />
        )}
        {showVote && pointerIndex >= 0 && (
          <ClockArrow testId="clock-hand" length={handLength} angle={handAngle} size="big" />
        )}
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
          {game.phase !== 'setup' && (
            <p className="text-lg font-semibold text-indigo-200" data-testid="phase">
              {phaseLabel(game)}
            </p>
          )}
          {game.phase === 'ended' && (
            <p className="text-base font-semibold text-amber-200" role="status">
              {winnerLabel(game.winner)}
            </p>
          )}
          {showVote && (
            <VoteOverlay
              state={state}
              selfId={selfId}
              nomination={nomination}
              onSetHand={onSetHand}
              onResult={onResult}
            />
          )}
          {setup.script && !showVote && logo && (
            <img
              src={logo}
              alt={setup.script.meta.hideTitle ? (setup.script.meta.name ?? '') : ''}
              className="max-w-[40%] object-contain"
              style={{ maxHeight: '25cqw' }}
            />
          )}
          {setup.script && !showVote && !(logo && setup.script.meta.hideTitle) && (
            <p className="max-w-[50%] truncate font-semibold text-slate-200">
              {setup.script.meta.name}
            </p>
          )}
          <p className="text-sm text-slate-400" data-testid="alive-count">
            {count === 0 ? 'No players yet' : `${alive} / ${count} alive`}
          </p>
          {setup.tokens.length > 0 && !showVote && (
            <ul className="flex flex-wrap justify-center gap-1" aria-label="Fabled and loric">
              {setup.tokens.map((t) => (
                <li key={t.id} title={t.name}>
                  <Token role={t} size="sm" />
                </li>
              ))}
            </ul>
          )}
        </div>
        <ol>
          {setup.seats.map((seat, index) => {
            const angle = seatAngle(index);
            const menu = onSelectSeat ? [] : (seatMenu?.(seat) ?? []);
            return (
              <Seat
                key={seat.id}
                seat={seat}
                name={names.get(seat.playerId) ?? 'Unknown'}
                role={seat.roleId ? roles.get(seat.roleId) : undefined}
                revealedRole={seat.revealedRoleId ? roles.get(seat.revealedRoleId) : undefined}
                vote={
                  nomination && game.phase === 'day'
                    ? {
                        raised:
                          nomination.status !== 'closed' && (nomination.hands[seat.id] ?? false),
                        pointer: pointer === seat.id,
                        nominee: nomination.nomineeSeatId === seat.id,
                        nominator: nomination.nominatorSeatId === seat.id,
                      }
                    : undefined
                }
                onBlock={game.phase === 'day' && game.block?.seatId === seat.id}
                speakPosition={game.speakQueue.indexOf(seat.playerId) + 1 || undefined}
                roles={roles}
                angle={angle}
                layout={layout}
                isSelf={seat.playerId === selfId}
                selected={seat.id === selectedSeatId}
                voice={{
                  speaking: speaking.has(seat.playerId),
                  muted: voiceMuted.has(seat.playerId),
                  away: away.has(seat.playerId),
                }}
                video={seatVideo?.(seat.playerId)}
                onSelect={onSelectSeat && (() => onSelectSeat(seat.id))}
                menu={menu}
                menuOpen={menuSeatId === seat.id && menu.length > 0}
                onToggleMenu={() =>
                  setMenuSeatId((open) => (open === seat.id ? undefined : seat.id))
                }
              />
            );
          })}
        </ol>
      </div>
    </section>
  );
}

interface SeatVoice {
  speaking: boolean;
  muted: boolean;
  /** In a private call or with the storyteller. */
  away: boolean;
}

interface SeatVote {
  raised: boolean;
  pointer: boolean;
  nominee: boolean;
  nominator: boolean;
}

function Seat({
  seat,
  name,
  role,
  revealedRole,
  vote,
  onBlock,
  speakPosition,
  roles,
  angle,
  layout,
  isSelf,
  selected,
  voice,
  video,
  onSelect,
  menu,
  menuOpen,
  onToggleMenu,
}: {
  seat: SeatView;
  name: string;
  role: ResolvedRole | undefined;
  /** End-of-game reveal: the character this seat really was (e.g. `Is the Clone`). */
  revealedRole: ResolvedRole | undefined;
  vote: SeatVote | undefined;
  onBlock: boolean;
  /** Place in the queue of players asking to speak (1 = next). */
  speakPosition: number | undefined;
  roles: Map<string, ResolvedRole>;
  angle: number;
  layout: SeatLayout;
  isSelf: boolean;
  selected: boolean;
  voice: SeatVoice;
  video?: ReactNode;
  onSelect?: () => void;
  menu: SeatMenuItem[];
  menuOpen: boolean;
  onToggleMenu: () => void;
}) {
  const at = (radius: number, angleOffset = 0) => ({
    left: `${50 + radius * Math.cos(angle + angleOffset)}%`,
    top: `${50 + radius * Math.sin(angle + angleOffset)}%`,
  });
  const actual = revealedRole ?? role;
  // A player's own guess stands in for a character they cannot see.
  const guess = !actual && seat.note?.roleId ? roles.get(seat.note.roleId) : undefined;
  const shown = actual ?? guess;
  const reminders = [
    ...seat.reminders.map((reminder) => ({ reminder, note: false })),
    ...(seat.note?.reminders ?? []).map((reminder) => ({ reminder, note: true })),
  ];
  const label = [
    name,
    actual?.name,
    guess && `your guess: ${guess.name}`,
    seat.note?.reminders.length &&
      `${seat.note.reminders.length} ${seat.note.reminders.length === 1 ? 'note' : 'notes'}`,
    revealedRole && role && `thought to be ${role.name}`,
    seat.alive ? undefined : 'dead',
    seat.diesAtDawn && 'dies at dawn',
    !seat.alive && !seat.ghostVoteUsed && 'ghost vote',
    seat.drunk && 'drunk',
    seat.poisoned && 'poisoned',
    vote?.nominee && 'nominated',
    onBlock && 'on the block',
    vote?.raised && 'hand raised',
    speakPosition && `asking to speak (${speakPosition})`,
    voice.speaking && 'speaking',
    voice.muted && 'muted',
    voice.away && 'talking privately',
  ]
    .filter(Boolean)
    .join(', ');

  // Pointer, nominee and speaking are shown as a ring around the whole card.
  const ring = vote?.pointer
    ? 'ring-4 ring-amber-300'
    : vote?.nominee
      ? 'ring-2 ring-red-400'
      : voice.speaking
        ? 'ring-4 ring-emerald-400'
        : '';
  const token = (
    <span className="relative block h-full w-full">
      <Token
        role={shown}
        alignment={guess ? undefined : seat.alignment}
        size="fill"
        dead={!seat.alive}
        showName
        dashed={guess !== undefined}
      />
      {!seat.alive && !seat.ghostVoteUsed && (
        <span className="absolute -bottom-1 -left-1" title="Ghost vote available" aria-hidden>
          <Marker title="Ghost vote" className="bg-slate-500" letter="V" />
        </span>
      )}
      {!seat.alive && (
        <span className="absolute -right-1 -top-1 rounded-full bg-slate-950 px-1 text-xs text-slate-300">
          †
        </span>
      )}
      {seat.diesAtDawn && (
        <span
          className="absolute -right-1 -top-1 rounded-full border border-dashed border-red-300 bg-slate-950 p-0.5 text-red-300"
          title="Dies at dawn"
          data-testid="dies-at-dawn"
          aria-hidden
        >
          <Skull size={14} />
        </span>
      )}
      {(seat.drunk || seat.poisoned) && (
        <span className="absolute -bottom-1 -right-1 flex gap-0.5">
          {seat.drunk && <Marker title="Drunk" className="bg-amber-500" letter="D" />}
          {seat.poisoned && <Marker title="Poisoned" className="bg-emerald-600" letter="P" />}
        </span>
      )}
    </span>
  );

  const content = (
    <span
      className={`relative flex w-full flex-col rounded-lg border border-slate-700 bg-slate-900 ${ring}`}
      data-speaking={voice.speaking || undefined}
    >
      {video && <span className="block overflow-hidden rounded-t-lg [&>*]:w-full">{video}</span>}
      <span
        className={`flex min-w-0 flex-col items-center ${video ? 'rounded-b-lg' : 'rounded-lg'} px-1 py-0.5 leading-tight ${isSelf ? 'bg-indigo-500/30' : ''}`}
        style={{ fontSize: `max(0.7rem, ${layout.width * 0.12}cqw)` }}
      >
        <span
          className={`max-w-full truncate font-medium ${isSelf ? 'text-indigo-100' : 'text-slate-100'} ${seat.alive ? '' : 'line-through decoration-slate-500'}`}
        >
          {name}
        </span>
        {revealedRole && role && (
          <span className="max-w-full truncate text-[0.8em] text-slate-400">
            thought to be {role.name}
          </span>
        )}
        {onBlock && (
          <span
            className="rounded bg-red-600 px-1 text-[0.7em] font-semibold uppercase text-white"
            data-testid="on-the-block"
          >
            On the block
          </span>
        )}
        {vote?.nominee && <span className="text-[0.7em] uppercase text-red-300">Nominee</span>}
        {vote?.nominator && (
          <span className="text-[0.7em] uppercase text-slate-400">Nominator</span>
        )}
      </span>
      {vote?.raised && (
        <span className="absolute -left-2 -top-2 text-lg" title="Hand raised" aria-hidden>
          ✋
        </span>
      )}
      {speakPosition && (
        <span
          className="absolute -right-2 -top-2 flex items-center gap-0.5 rounded-full bg-amber-400 px-1 text-xs font-bold text-slate-950 shadow"
          title={`Asking to speak (${speakPosition})`}
          data-testid="speak-hand"
          aria-hidden
        >
          <Hand size={12} />
          {speakPosition}
        </span>
      )}
      {(voice.muted || voice.away) && (
        <span
          className="absolute left-1 top-1 flex gap-0.5 rounded bg-slate-950/80 p-0.5 text-slate-200"
          aria-hidden
        >
          {voice.muted && (
            <span title="Muted">
              <MicOff size={14} />
            </span>
          )}
          {voice.away && (
            <span title="Talking privately">
              <PhoneCall size={14} />
            </span>
          )}
        </span>
      )}
    </span>
  );

  // The token sits just inside the card, towards the board centre.
  // How far the card reaches towards the centre depends on the angle and on its height.
  const halfWidth = layout.width / 2;
  const halfHeight = video ? layout.width * 0.7 : layout.width * 0.2;
  const reach = Math.min(
    halfWidth / Math.max(Math.abs(Math.cos(angle)), 1e-6),
    halfHeight / Math.max(Math.abs(Math.sin(angle)), 1e-6),
  );
  const tokenAt = layout.radius - reach - 1 - layout.token / 2;
  const reminderAt = (row: number) => tokenAt - layout.token / 2 - 3.5 - row * 6;
  const activate = onSelect ?? (menu.length > 0 ? onToggleMenu : undefined);

  return (
    <li>
      <div
        className={`group absolute -translate-x-1/2 -translate-y-1/2 hover:z-30 ${activate ? 'cursor-pointer' : ''}`}
        style={{
          ...at(tokenAt),
          width: `${layout.token}%`,
          fontSize: `${layout.token * 0.3}cqw`,
        }}
        data-testid={`token-${seat.id}`}
        onClick={activate}
        aria-hidden
      >
        <span className="block aspect-square w-full">{token}</span>
        {shown?.ability && <AbilityCard ability={shown.ability} above={Math.sin(angle) > 0.1} />}
      </div>
      <div
        className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
        style={{ ...at(layout.radius), width: `${layout.width}%` }}
        data-testid={`seat-${seat.id}`}
      >
        {onSelect ? (
          <button
            type="button"
            onClick={onSelect}
            aria-label={label}
            aria-pressed={selected}
            className={`flex w-full rounded-xl p-0.5 ${selected ? 'bg-indigo-500/20 ring-2 ring-indigo-400' : 'hover:bg-slate-800/60'}`}
          >
            {content}
          </button>
        ) : menu.length > 0 ? (
          <button
            type="button"
            onClick={onToggleMenu}
            aria-label={label}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title={`Actions for ${name}`}
            className={`flex w-full cursor-pointer rounded-xl p-0.5 ${menuOpen ? 'bg-slate-800/80' : 'hover:bg-slate-800/60'}`}
          >
            {content}
          </button>
        ) : (
          <div className="flex w-full p-0.5" aria-label={label} role="group">
            {content}
          </div>
        )}
        {menuOpen && (
          <ul
            role="menu"
            aria-label={`Actions for ${name}`}
            className="absolute left-1/2 top-full z-20 mt-1 flex w-max -translate-x-1/2 flex-col rounded-lg border border-slate-700 bg-slate-900 p-1 text-sm shadow-lg"
          >
            {menu.map((item) => (
              <li key={item.label} role="none">
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    onToggleMenu();
                    item.onClick?.();
                  }}
                  className="w-full rounded-md px-3 py-1.5 text-left text-slate-100 hover:bg-slate-800 disabled:cursor-default disabled:text-slate-500 disabled:hover:bg-transparent"
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {reminders.slice(0, MAX_VISIBLE_REMINDERS).map(({ reminder, note }, i) => {
        const source = reminder.roleId ? roles.get(reminder.roleId) : undefined;
        const row = Math.floor(i / 2);
        const offset = reminders.length > 1 ? (i % 2 === 0 ? -0.09 : 0.09) : 0;
        const text = source ? `${source.name}: ${reminder.text}` : reminder.text;
        return (
          <div
            key={reminder.id}
            className="absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
            style={at(reminderAt(row), offset)}
            title={note ? `Your note – ${text}` : text}
            data-note={note || undefined}
          >
            {source ? (
              <Token role={source} size="xs" dashed={note} />
            ) : (
              <span
                className={`h-7 w-7 rounded-full border border-slate-500 bg-slate-700 ${note ? 'border-dashed' : ''}`}
              />
            )}
            <span className="max-w-16 truncate text-[0.6rem] leading-tight text-slate-300">
              {reminder.text}
            </span>
          </div>
        );
      })}
      {reminders.length > MAX_VISIBLE_REMINDERS && (
        <span
          className="absolute -translate-x-1/2 -translate-y-1/2 text-xs text-slate-400"
          style={at(reminderAt(MAX_VISIBLE_REMINDERS / 2))}
        >
          +{reminders.length - MAX_VISIBLE_REMINDERS}
        </span>
      )}
    </li>
  );
}

function Marker({
  title,
  letter,
  className,
}: {
  title: string;
  letter: string;
  className: string;
}) {
  return (
    <span
      title={title}
      aria-label={title}
      className={`flex h-4 w-4 items-center justify-center rounded-full text-[0.6rem] font-bold text-white ${className}`}
    >
      {letter}
    </span>
  );
}

/** The full ability of a character, shown while hovering a seat token. */
function AbilityCard({ ability, above }: { ability: string; above: boolean }) {
  return (
    <span
      data-testid="ability-card"
      className={`pointer-events-none absolute left-1/2 z-30 hidden w-64 -translate-x-1/2 rounded-xl border border-slate-600 bg-slate-900/95 p-3 text-left text-sm font-normal leading-snug text-slate-200 shadow-2xl group-hover:block ${above ? 'bottom-full mb-2' : 'top-full mt-2'}`}
    >
      {ability}
    </span>
  );
}

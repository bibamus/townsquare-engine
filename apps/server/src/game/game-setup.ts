import { randomInt as cryptoRandomInt, randomUUID } from 'node:crypto';
import {
  BAG_TEAMS,
  MAX_REMINDERS_PER_SEAT,
  META_ID,
  SEAT_TEAMS,
  TOKEN_TEAMS,
  exportScript,
  hasPublicReminders,
  hasSpecial,
  isRoleReminder,
  lookupDistribution,
  parseRoleLibrary,
  replacesCharacter,
  resolveScript,
  teamAlignment,
  type Alignment,
  type BagTeam,
  type LibraryInfo,
  type LibraryLayer,
  type ReminderToken,
  type ResolvedRole,
  type ResolvedScript,
  type RoleCatalog,
  type SeatView,
  type SetupTable,
  type SetupView,
  type TeamDistribution,
} from '@townsquare/shared';
import { AppError } from '../errors.js';

export type RandomInt = (maxExclusive: number) => number;

export interface GameSetupOptions {
  /** Returns the current operator/demo catalog (it may be reloaded at runtime). */
  catalog: () => RoleCatalog;
  setupTable: SetupTable;
  randomInt?: RandomInt;
}

export interface Seat {
  id: string;
  playerId: string;
  roleId: string | undefined;
  alive: boolean;
  ghostVoteUsed: boolean;
  alignment: Alignment | undefined;
  drunk: boolean;
  poisoned: boolean;
  /** Killed at night; the death becomes public when the day begins. */
  diesAtDawn: boolean;
  reminders: ReminderToken[];
}

const newSeat = (playerId: string): Seat => ({
  id: randomUUID(),
  playerId,
  roleId: undefined,
  alive: true,
  ghostVoteUsed: false,
  alignment: undefined,
  drunk: false,
  poisoned: false,
  diesAtDawn: false,
  reminders: [],
});

export interface SetupViewOptions {
  /** End of game: everyone sees the full grimoire. */
  reveal?: boolean;
}

interface RoomLibrary {
  layer: LibraryLayer;
  info: LibraryInfo;
}

interface Note {
  roleId: string | undefined;
  reminders: ReminderToken[];
}

const isSelection = (role: ResolvedRole, name: string) => hasSpecial(role, 'selection', name);

/** Script, seating and character assignment of a room before the game starts. */
export class GameSetup {
  private seats: Seat[] = [];
  private rawScript: unknown[] | undefined;
  private script: ResolvedScript | undefined;
  private roomLibrary: RoomLibrary | undefined;
  private tokenIds: string[] = [];
  /** Characters the storyteller put in the bag (may repeat); only the storyteller sees it. */
  private bag: string[] = [];
  /** Players' private notes: player ID → seat ID → note. */
  private notes = new Map<string, Map<string, Note>>();
  private readonly randomInt: RandomInt;

  constructor(private readonly options: GameSetupOptions) {
    this.randomInt = options.randomInt ?? ((max) => cryptoRandomInt(max));
  }

  private get catalog(): RoleCatalog {
    return this.options.catalog().with(this.roomLibrary?.layer);
  }

  // -------------------------------------------------------------------------
  // Seats
  // -------------------------------------------------------------------------

  addSeat(playerId: string): void {
    if (this.seats.some((s) => s.playerId === playerId)) return;
    this.seats.push(newSeat(playerId));
  }

  removeSeat(playerId: string): void {
    const seat = this.seats.find((s) => s.playerId === playerId);
    this.seats = this.seats.filter((s) => s.playerId !== playerId);
    this.notes.delete(playerId);
    if (seat) for (const notes of this.notes.values()) notes.delete(seat.id);
  }

  reorderSeats(seatIds: readonly string[]): void {
    const byId = new Map(this.seats.map((s) => [s.id, s]));
    if (seatIds.length !== byId.size || new Set(seatIds).size !== seatIds.length) {
      throw new AppError('VALIDATION_ERROR', 'The seat order must list every seat exactly once');
    }
    this.seats = seatIds.map((id) => {
      const seat = byId.get(id);
      if (!seat) throw new AppError('SEAT_NOT_FOUND', `Unknown seat ${id}`);
      return seat;
    });
  }

  // -------------------------------------------------------------------------
  // Script & libraries
  // -------------------------------------------------------------------------

  loadScript(input: unknown): ResolvedScript {
    const result = resolveScript(input, this.catalog);
    if (!result.ok) {
      throw new AppError('INVALID_SCRIPT', result.errors.slice(0, 10).join('\n'));
    }
    this.rawScript = input as unknown[];
    this.applyScript(result.value);
    return result.value;
  }

  loadEdition(editionId: string): ResolvedScript {
    const edition = this.catalog.getEdition(editionId);
    if (!edition) throw new AppError('NOT_FOUND', `Unknown edition "${editionId}"`);
    const ids = edition.roles ?? [];
    if (ids.length === 0) throw new AppError('INVALID_SCRIPT', 'This edition lists no characters');
    return this.loadScript([{ id: META_ID, name: edition.name, author: edition.author }, ...ids]);
  }

  setRoomLibrary(input: unknown): void {
    let roomLibrary: RoomLibrary | undefined;
    if (input !== null) {
      const result = parseRoleLibrary(input, { id: 'room', name: 'Room library' });
      if (!result.ok) {
        throw new AppError('INVALID_LIBRARY', result.errors.slice(0, 10).join('\n'));
      }
      const library = result.value;
      roomLibrary = {
        layer: { tier: 'room-library', library },
        info: {
          id: library.id,
          name: library.name,
          version: library.version,
          source: 'room-library',
          roleCount: library.roles.length,
          warnings: result.warnings,
        },
      };
    }
    // Re-resolve so placeholders pick up (or lose) the new definitions. The change is all or
    // nothing: a library the loaded script cannot be resolved with is rejected.
    let script: ResolvedScript | undefined;
    if (this.rawScript) {
      const result = resolveScript(this.rawScript, this.options.catalog().with(roomLibrary?.layer));
      if (!result.ok) {
        throw new AppError(
          'INVALID_LIBRARY',
          [
            'The loaded script cannot be used with this library:',
            ...result.errors.slice(0, 10),
          ].join('\n'),
        );
      }
      script = result.value;
    }
    this.roomLibrary = roomLibrary;
    if (script) this.applyScript(script);
  }

  private applyScript(script: ResolvedScript): void {
    this.script = script;
    const onScript = new Set(script.roles.map((r) => r.id));
    for (const seat of this.seats) {
      if (seat.roleId && !onScript.has(seat.roleId)) this.setSeatRole(seat, undefined);
    }
    this.tokenIds = this.tokenIds.filter((id) => this.findToken(id));
    this.bag = this.bag.flatMap((id) => {
      const role = this.findScriptRole(id);
      return role && BAG_TEAMS.includes(role.team as BagTeam) ? [role.id] : [];
    });
    for (const seat of this.seats) {
      seat.reminders = seat.reminders.filter((r) => r.roleId === null || this.findRole(r.roleId));
    }
    for (const [playerId, notes] of this.notes) {
      for (const [seatId, note] of notes) {
        if (note.roleId && !this.findScriptRole(note.roleId)) note.roleId = undefined;
        note.reminders = note.reminders.filter((r) => r.roleId === null || this.findRole(r.roleId));
        this.pruneNote(playerId, seatId);
      }
    }
  }

  exportScript(options: { mode?: 'original' | 'full'; strict?: boolean }): unknown[] {
    if (!this.script) throw new AppError('INVALID_SCRIPT', 'No script is loaded');
    return exportScript(this.script, options);
  }

  // -------------------------------------------------------------------------
  // Characters
  // -------------------------------------------------------------------------

  assignRole(seatId: string, roleId: string | null): void {
    const seat = this.getSeat(seatId);
    if (roleId === null) {
      this.setSeatRole(seat, undefined);
      return;
    }
    const role = this.findScriptRole(roleId);
    if (!role || !SEAT_TEAMS.includes(role.team)) {
      throw new AppError('ROLE_NOT_FOUND', 'This character is not on the script');
    }
    this.setSeatRole(seat, role.id);
  }

  /** A new character starts with its team's default alignment. */
  private setSeatRole(seat: Seat, roleId: string | undefined): void {
    if (seat.roleId !== roleId) seat.alignment = undefined;
    seat.roleId = roleId;
  }

  /** Fills the bag randomly to match the setup table and deals it out. */
  randomize(): void {
    this.fillBag();
    this.dealBag();
  }

  // -------------------------------------------------------------------------
  // Bag
  // -------------------------------------------------------------------------

  get bagRoleIds(): readonly string[] {
    return this.bag;
  }

  /** The storyteller's choice of characters to hand out (duplicates allowed). */
  setBag(roleIds: readonly string[]): void {
    if (!this.script) throw new AppError('SETUP_FAILED', 'Load a script first');
    this.bag = roleIds.map((id) => {
      const role = this.findScriptRole(id);
      if (!role || !BAG_TEAMS.includes(role.team as BagTeam)) {
        throw new AppError('ROLE_NOT_FOUND', `"${id}" cannot be put in the bag`);
      }
      return role.id;
    });
  }

  /** Replaces the bag with a random selection that matches the setup table. */
  fillBag(): void {
    if (!this.script) throw new AppError('SETUP_FAILED', 'Load a script first');
    const players = this.bagSeats().length;
    const distribution = lookupDistribution(this.options.setupTable, players);
    if (!distribution) {
      throw new AppError('SETUP_FAILED', `No setup is defined for ${players} players`);
    }
    this.bag = this.drawBag(distribution).map((r) => r.id);
  }

  /** Hands the bag out to every non-traveller seat in random order. */
  dealBag(): void {
    if (!this.script) throw new AppError('SETUP_FAILED', 'Load a script first');
    const seats = this.bagSeats();
    if (seats.length === 0) throw new AppError('SETUP_FAILED', 'Nobody has joined yet');
    if (this.bag.length !== seats.length) {
      throw new AppError(
        'SETUP_FAILED',
        `The bag holds ${this.bag.length} character(s) but ${seats.length} player(s) need one`,
      );
    }
    const bag = [...this.bag];
    this.shuffle(bag);
    seats.forEach((seat, index) => this.setSeatRole(seat, bag[index]));
  }

  /** Seats that draw from the bag: everyone except travellers. */
  private bagSeats(): Seat[] {
    return this.seats.filter((s) => this.seatTeam(s) !== 'traveller');
  }

  private drawBag(distribution: TeamDistribution): ResolvedRole[] {
    const script = this.script!;
    const candidates = (team: BagTeam) =>
      script.roles.filter(
        (r) => r.team === team && r.source !== 'placeholder' && !isSelection(r, 'bag-disabled'),
      );

    const picked = new Map<BagTeam, ResolvedRole[]>();
    for (const team of BAG_TEAMS) {
      const pool = candidates(team);
      this.shuffle(pool);
      picked.set(team, pool.slice(0, distribution[team]));
    }

    const all = [...picked.values()].flat();
    const duplicates = {
      good: all.some((r) => isSelection(r, 'good-duplicate')),
      evil: all.some((r) => isSelection(r, 'evil-duplicate')),
    };

    for (const team of BAG_TEAMS) {
      const roles = picked.get(team)!;
      const missing = distribution[team] - roles.length;
      if (missing <= 0) continue;
      const alignment = teamAlignment(team);
      const pool = candidates(team).filter(
        (r) =>
          isSelection(r, 'bag-duplicate') || (alignment !== undefined && duplicates[alignment]),
      );
      if (pool.length === 0) {
        throw new AppError(
          'SETUP_FAILED',
          `The script has too few ${team} characters (needs ${distribution[team]})`,
        );
      }
      for (let i = 0; i < missing; i++) roles.push(pool[this.randomInt(pool.length)]!);
    }
    return [...picked.values()].flat();
  }

  private shuffle<T>(items: T[]): void {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.randomInt(i + 1);
      [items[i], items[j]] = [items[j]!, items[i]!];
    }
  }

  setTokens(roleIds: readonly string[]): void {
    const ids: string[] = [];
    for (const roleId of roleIds) {
      const role = this.findToken(roleId);
      if (!role) throw new AppError('ROLE_NOT_FOUND', `"${roleId}" is not a fabled or loric`);
      if (!ids.includes(role.id)) ids.push(role.id);
    }
    this.tokenIds = ids;
  }

  // -------------------------------------------------------------------------
  // Grimoire
  // -------------------------------------------------------------------------

  setAlive(seatId: string, alive: boolean): void {
    const seat = this.getSeat(seatId);
    seat.alive = alive;
    seat.diesAtDawn = false;
    if (alive) seat.ghostVoteUsed = false;
  }

  setDiesAtDawn(seatId: string, pending: boolean): void {
    const seat = this.getSeat(seatId);
    if (pending && !seat.alive) throw new AppError('NOT_ALLOWED', 'This player is already dead');
    seat.diesAtDawn = pending;
  }

  /** Kills every seat marked to die at dawn. */
  applyDawnDeaths(): void {
    for (const seat of this.seats) {
      if (seat.diesAtDawn) this.setAlive(seat.id, false);
    }
  }

  clearDawnDeaths(): void {
    for (const seat of this.seats) seat.diesAtDawn = false;
  }

  setGhostVote(seatId: string, used: boolean): void {
    this.getSeat(seatId).ghostVoteUsed = used;
  }

  restoreGhostVotes(): void {
    for (const seat of this.seats) seat.ghostVoteUsed = false;
  }

  /** Clears the grimoire for a new game; script, seating and characters are kept. */
  resetForNewGame(): void {
    for (const seat of this.seats) {
      Object.assign(seat, {
        alive: true,
        ghostVoteUsed: false,
        alignment: undefined,
        drunk: false,
        poisoned: false,
        diesAtDawn: false,
        reminders: [],
      });
    }
    this.notes.clear();
  }

  /** Throws unless a script is loaded and every seat has a character. */
  assertReadyToStart(): void {
    if (!this.script) throw new AppError('SETUP_FAILED', 'Load a script first');
    if (this.seats.length === 0) throw new AppError('SETUP_FAILED', 'Nobody has joined yet');
    const unassigned = this.seats.filter((s) => !s.roleId).length;
    if (unassigned > 0) {
      throw new AppError('SETUP_FAILED', `${unassigned} seat(s) have no character`);
    }
  }

  setStatus(seatId: string, status: { drunk?: boolean; poisoned?: boolean }): void {
    const seat = this.getSeat(seatId);
    if (status.drunk !== undefined) seat.drunk = status.drunk;
    if (status.poisoned !== undefined) seat.poisoned = status.poisoned;
  }

  setAlignment(seatId: string, alignment: Alignment | null): void {
    this.getSeat(seatId).alignment = alignment ?? undefined;
  }

  /** Places a reminder of a character on the script (or in play), or a custom note. */
  addReminder(seatId: string, roleId: string | null, text: string): ReminderToken {
    const seat = this.getSeat(seatId);
    const reminder = this.newReminder(seat.reminders, roleId, text);
    seat.reminders.push(reminder);
    return reminder;
  }

  private newReminder(
    existing: readonly ReminderToken[],
    roleId: string | null,
    text: string,
  ): ReminderToken {
    if (existing.length >= MAX_REMINDERS_PER_SEAT) {
      throw new AppError(
        'VALIDATION_ERROR',
        `A seat can hold at most ${MAX_REMINDERS_PER_SEAT} reminders`,
      );
    }
    let canonical: string | null = null;
    if (roleId !== null) {
      const role = this.findRole(roleId);
      if (!role) throw new AppError('ROLE_NOT_FOUND', 'This character is not on the script');
      if (!isRoleReminder(role, text)) {
        throw new AppError('VALIDATION_ERROR', `"${role.name}" has no reminder "${text}"`);
      }
      canonical = role.id;
    }
    return { id: randomUUID(), roleId: canonical, text };
  }

  removeReminder(seatId: string, reminderId: string): void {
    const seat = this.getSeat(seatId);
    const before = seat.reminders.length;
    seat.reminders = seat.reminders.filter((r) => r.id !== reminderId);
    if (seat.reminders.length === before) throw new AppError('NOT_FOUND', 'Reminder not found');
  }

  // -------------------------------------------------------------------------
  // Player notes
  // -------------------------------------------------------------------------

  /** The character a player suspects on a seat (`null` clears the guess). */
  setNoteRole(playerId: string, seatId: string, roleId: string | null): void {
    this.getSeat(seatId);
    let canonical: string | undefined;
    if (roleId !== null) {
      const role = this.findScriptRole(roleId);
      if (!role || !SEAT_TEAMS.includes(role.team)) {
        throw new AppError('ROLE_NOT_FOUND', 'This character is not on the script');
      }
      canonical = role.id;
    }
    this.note(playerId, seatId).roleId = canonical;
    this.pruneNote(playerId, seatId);
  }

  addNoteReminder(
    playerId: string,
    seatId: string,
    roleId: string | null,
    text: string,
  ): ReminderToken {
    this.getSeat(seatId);
    const note = this.note(playerId, seatId);
    try {
      const reminder = this.newReminder(note.reminders, roleId, text);
      note.reminders.push(reminder);
      return reminder;
    } finally {
      this.pruneNote(playerId, seatId);
    }
  }

  removeNoteReminder(playerId: string, seatId: string, reminderId: string): void {
    const note = this.notes.get(playerId)?.get(seatId);
    const before = note?.reminders.length ?? 0;
    if (note) note.reminders = note.reminders.filter((r) => r.id !== reminderId);
    if ((note?.reminders.length ?? 0) === before) {
      throw new AppError('NOT_FOUND', 'Reminder not found');
    }
    this.pruneNote(playerId, seatId);
  }

  private note(playerId: string, seatId: string): Note {
    let notes = this.notes.get(playerId);
    if (!notes) this.notes.set(playerId, (notes = new Map()));
    let note = notes.get(seatId);
    if (!note) notes.set(seatId, (note = { roleId: undefined, reminders: [] }));
    return note;
  }

  /** Forgets empty notes. */
  private pruneNote(playerId: string, seatId: string): void {
    const notes = this.notes.get(playerId);
    const note = notes?.get(seatId);
    if (note && !note.roleId && note.reminders.length === 0) notes!.delete(seatId);
    if (notes?.size === 0) this.notes.delete(playerId);
  }

  getSeat(seatId: string): Seat {
    const seat = this.seats.find((s) => s.id === seatId);
    if (!seat) throw new AppError('SEAT_NOT_FOUND', 'Seat not found');
    return seat;
  }

  /** Seats in seating order (read-only for callers). */
  getSeats(): readonly Readonly<Seat>[] {
    return this.seats;
  }

  seatOf(playerId: string): Readonly<Seat> | undefined {
    return this.seats.find((s) => s.playerId === playerId);
  }

  get tokensInPlay(): readonly string[] {
    return this.tokenIds;
  }

  /** Characters on a seat plus fabled / loric tokens in play. */
  rolesInPlay(): ResolvedRole[] {
    const ids = new Set<string>(this.tokenIds);
    for (const seat of this.seats) if (seat.roleId) ids.add(seat.roleId);
    return [...ids].flatMap((id) => this.findRole(id) ?? []);
  }

  /** A character on the script, or a fabled / loric in play. */
  findRole(id: string): ResolvedRole | undefined {
    return this.findScriptRole(id) ?? this.findToken(id);
  }

  private findScriptRole(id: string): ResolvedRole | undefined {
    const canonical = this.catalog.canonicalId(id);
    return this.script?.roles.find((r) => r.id === canonical);
  }

  /** Fabled / loric from the script, or any from the role libraries. */
  private findToken(id: string): ResolvedRole | undefined {
    const fromScript = this.findScriptRole(id);
    const role = fromScript ?? this.toResolved(this.catalog.get(id));
    return role && TOKEN_TEAMS.includes(role.team) ? role : undefined;
  }

  private toResolved(entry: ReturnType<RoleCatalog['get']>): ResolvedRole | undefined {
    return entry ? { ...entry.role, source: entry.source } : undefined;
  }

  private seatTeam(seat: Seat) {
    return seat.roleId ? this.findScriptRole(seat.roleId)?.team : undefined;
  }

  // -------------------------------------------------------------------------
  // View
  // -------------------------------------------------------------------------

  view(viewerId: string, isStoryteller: boolean, options: SetupViewOptions = {}): SetupView {
    const script = this.script;
    const nonTravellers = this.seats.filter((s) => this.seatTeam(s) !== 'traveller').length;
    const distribution = lookupDistribution(this.options.setupTable, nonTravellers) ?? null;

    const view: SetupView = {
      script: script
        ? {
            meta: script.meta,
            roles: script.roles,
            jinxes: script.jinxes,
            nightOrder: script.nightOrder,
          }
        : null,
      seats: this.seats.map((seat) =>
        this.seatView(seat, viewerId, isStoryteller || options.reveal === true, options.reveal),
      ),
      tokens: this.tokenIds.flatMap((id) => this.findToken(id) ?? []),
      distribution,
    };

    if (isStoryteller) {
      view.storyteller = {
        scriptWarnings: script?.warnings ?? [],
        assignmentWarnings: this.assignmentWarnings(distribution),
        roomLibrary: this.roomLibrary?.info ?? null,
        bag: [...this.bag],
      };
    }
    return view;
  }

  /** `isStoryteller`: full grimoire access (the storyteller, or everyone at the reveal). */
  private seatView(seat: Seat, viewerId: string, isStoryteller: boolean, reveal = false): SeatView {
    const own = seat.playerId === viewerId;
    const view: SeatView = {
      id: seat.id,
      playerId: seat.playerId,
      alive: seat.alive,
      ghostVoteUsed: seat.ghostVoteUsed,
      reminders: [],
    };
    if (reveal) {
      const replacement = seat.reminders.find((r) => {
        const role = r.roleId === null ? undefined : this.findRole(r.roleId);
        return role !== undefined && replacesCharacter(role);
      });
      if (replacement?.roleId) view.revealedRoleId = replacement.roleId;
    }
    if (seat.roleId && (isStoryteller || own || this.seatTeam(seat) === 'traveller')) {
      view.roleId = seat.roleId;
    }
    if (seat.alignment && (isStoryteller || own)) view.alignment = seat.alignment;
    if (isStoryteller) {
      view.reminders = seat.reminders.map((r) => ({ ...r }));
      view.drunk = seat.drunk;
      view.poisoned = seat.poisoned;
      if (seat.diesAtDawn) view.diesAtDawn = true;
    } else {
      view.reminders = seat.reminders.filter((r) => {
        const role = r.roleId === null ? undefined : this.findRole(r.roleId);
        return role !== undefined && hasPublicReminders(role);
      });
    }
    const note = this.notes.get(viewerId)?.get(seat.id);
    if (note) {
      view.note = {
        ...(note.roleId && { roleId: note.roleId }),
        reminders: note.reminders.map((r) => ({ ...r })),
      };
    }
    return view;
  }

  private assignmentWarnings(distribution: TeamDistribution | null): string[] {
    if (!this.script) return [];
    const warnings: string[] = [];
    const roles = this.seats.flatMap((s) =>
      s.roleId ? (this.findScriptRole(s.roleId) ?? []) : [],
    );
    const unassigned = this.seats.length - roles.length;
    if (unassigned > 0) warnings.push(`${unassigned} seat(s) have no character`);
    if (roles.length === 0) return warnings;

    const nonTravellers = this.seats.length - roles.filter((r) => r.team === 'traveller').length;
    if (!distribution) {
      warnings.push(`No setup is defined for ${nonTravellers} players`);
    } else if (unassigned === 0) {
      const counts = { townsfolk: 0, outsider: 0, minion: 0, demon: 0 };
      for (const role of roles) if (role.team in counts) counts[role.team as BagTeam] += 1;
      const mismatch = BAG_TEAMS.filter((t) => counts[t] !== distribution[t]);
      if (mismatch.length > 0) {
        const hasSetup = roles.some((r) => r.setup);
        warnings.push(
          `Distribution differs from the setup table (${mismatch
            .map((t) => `${t} ${counts[t]}/${distribution[t]}`)
            .join(', ')})${hasSetup ? ' – a character in play modifies setup' : ''}`,
        );
      }
    }

    const seen = new Map<string, number>();
    for (const role of roles) seen.set(role.id, (seen.get(role.id) ?? 0) + 1);
    const goodDup = roles.some((r) => isSelection(r, 'good-duplicate'));
    const evilDup = roles.some((r) => isSelection(r, 'evil-duplicate'));
    for (const [id, count] of seen) {
      if (count < 2) continue;
      const role = roles.find((r) => r.id === id)!;
      const alignment = teamAlignment(role.team);
      const allowed =
        isSelection(role, 'bag-duplicate') ||
        (alignment === 'good' && goodDup) ||
        (alignment === 'evil' && evilDup);
      if (!allowed) warnings.push(`"${role.name}" is assigned ${count} times`);
    }
    for (const role of new Set(roles)) {
      if (role.source === 'placeholder') warnings.push(`"${role.id}" is an unknown character`);
    }
    return warnings;
  }
}

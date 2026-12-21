import type { NominationView, RoomState, SessionInfo, Team } from '@townsquare/shared';
import { demoScript, rolesOfTeam } from './fixtures.js';
import { createRoom, joinRoom, session, type TestServer } from './server.js';
import { TestClient } from './test-client.js';

/** Everything that every participant must agree on once the room has settled. */
function publicFingerprint(state: RoomState): string {
  const teams = new Map(state.setup.script?.roles.map((r) => [r.id, r.team]));
  // Travellers are public; other characters are only known to their owner.
  const publicRole = (roleId: string | undefined) =>
    roleId !== undefined && teams.get(roleId) === 'traveller' ? roleId : null;
  return JSON.stringify({
    participants: state.participants.map((p) => [p.id, p.connected]),
    script: state.setup.script?.meta.name ?? null,
    seats: state.setup.seats.map((s) => [s.id, s.alive, s.ghostVoteUsed, publicRole(s.roleId)]),
    tokens: state.setup.tokens.map((t) => t.id),
    phase: state.game.phase,
    night: state.game.nightNumber,
    day: state.game.dayNumber,
    nominations: state.game.nominations.map((n) => [n.id, n.status, n.clockIndex, n.tally]),
    block: state.game.block,
    execution: state.game.execution,
    winner: state.game.winner,
    speakQueue: state.game.speakQueue,
  });
}

/** A room with a storyteller and seated players, all connected. */
export class Table {
  private constructor(
    readonly server: TestServer,
    readonly code: string,
    readonly st: TestClient,
    readonly players: TestClient[],
  ) {}

  /** Creates the room over HTTP, joins every player in seating order and connects them. */
  static async create(server: TestServer, names: string[], storyteller = 'Story'): Promise<Table> {
    const stSession = session(await createRoom(server, storyteller));
    const sessions: SessionInfo[] = [];
    for (const name of names)
      sessions.push(session(await joinRoom(server, stSession.roomCode, name)));
    const st = await TestClient.connect(server.url, storyteller, stSession, { checkViews: false });
    const players = await Promise.all(
      names.map((name, i) => TestClient.connect(server.url, name, sessions[i]!)),
    );
    const table = new Table(server, stSession.roomCode, st, players);
    await st.waitFor(
      (s) => s.participants.filter((p) => p.connected).length === names.length + 1,
      'everyone connected',
    );
    await table.sync();
    return table;
  }

  /** Connected participants (storyteller first). */
  get all(): TestClient[] {
    return [this.st, ...this.players].filter((c) => c.connected);
  }

  player(name: string): TestClient {
    const client = this.players.find((p) => p.name === name);
    if (!client) throw new Error(`No player ${name}`);
    return client;
  }

  seat(name: string): string {
    const playerId = this.player(name).playerId;
    const seat = this.st.state.setup.seats.find((s) => s.playerId === playerId);
    if (!seat) throw new Error(`${name} has no seat`);
    return seat.id;
  }

  nameOfSeat(seatId: string): string {
    const seat = this.st.state.setup.seats.find((s) => s.id === seatId);
    const player = this.players.find((p) => p.playerId === seat?.playerId);
    if (!player) throw new Error(`Unknown seat ${seatId}`);
    return player.name;
  }

  /** Waits until every connected participant matches the predicate. */
  async everyone(predicate: (state: RoomState) => boolean, label?: string): Promise<RoomState[]> {
    return Promise.all(this.all.map((c) => c.waitFor(predicate, label)));
  }

  /** Waits until every connected participant agrees with the storyteller's public state. */
  async sync(): Promise<void> {
    const expected = publicFingerprint(this.st.state);
    await this.everyone((s) => publicFingerprint(s) === expected, `sync with ${expected}`);
  }

  // ---------------------------------------------------------------------------
  // Setup
  // ---------------------------------------------------------------------------

  async loadDemoScript(): Promise<void> {
    await this.st.ok('setup:loadScript', { script: demoScript });
    await this.sync();
  }

  /**
   * Assigns characters by team: names listed under a team get distinct characters of that
   * team, everyone else a townsfolk. Returns the character ID per player name.
   */
  async assignTeams(
    teams: Partial<Record<Exclude<Team, 'townsfolk'>, string[]>>,
  ): Promise<Record<string, string>> {
    const teamOf = new Map<string, Team>();
    for (const [team, names] of Object.entries(teams) as [Team, string[]][]) {
      for (const name of names) teamOf.set(name, team);
    }
    const used = new Map<Team, number>();
    const assignment: Record<string, string> = {};
    for (const player of this.players) {
      const team = teamOf.get(player.name) ?? 'townsfolk';
      const index = used.get(team) ?? 0;
      const role = rolesOfTeam(this.st.state, team)[index];
      if (!role) throw new Error(`The script has too few plain ${team} characters`);
      used.set(team, index + 1);
      await this.st.ok('setup:assignRole', { seatId: this.seat(player.name), roleId: role.id });
      assignment[player.name] = role.id;
    }
    await this.sync();
    return assignment;
  }

  async start(): Promise<void> {
    await this.st.ok('game:start');
    await this.sync();
  }

  // ---------------------------------------------------------------------------
  // Game
  // ---------------------------------------------------------------------------

  /** Night â†’ day or day â†’ next night. */
  async advance(): Promise<RoomState> {
    await this.st.ok('game:advance');
    await this.sync();
    return this.st.state;
  }

  /** The storyteller resolves a night death. */
  async kill(name: string): Promise<void> {
    await this.st.ok('grimoire:setAlive', { seatId: this.seat(name), alive: false });
    await this.sync();
  }

  /** `nominator` nominates `nominee` and the nomination ID is returned. */
  async nominate(nominator: string, nominee: string): Promise<string> {
    const state = await this.player(nominator).ok('nomination:create', {
      nomineeSeatId: this.seat(nominee),
    });
    const nomination = state.game.nominations.at(-1);
    if (!nomination) throw new Error('Nomination missing');
    await this.sync();
    return nomination.id;
  }

  /** The named players raise their hands, then the clock hand runs until the vote closes. */
  async vote(
    nominationId: string,
    yes: string[],
    options: { hidden?: boolean } = {},
  ): Promise<NominationView> {
    for (const name of yes) await this.player(name).ok('vote:setHand', { raised: true });
    await this.st.ok('vote:start', { nominationId, secondsPerSeat: 0.5, ...options });
    const isClosed = (s: RoomState) =>
      s.game.nominations.find((n) => n.id === nominationId)?.status === 'closed';
    await this.everyone(isClosed, 'the vote to close');
    await this.sync();
    return this.st.state.game.nominations.find((n) => n.id === nominationId)!;
  }

  /** The storyteller executes a player (`null`: nobody is executed today). */
  async execute(name: string | null): Promise<void> {
    await this.st.ok('day:execute', { seatId: name === null ? null : this.seat(name) });
    await this.sync();
  }
}

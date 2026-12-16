# PoC / MVP Plan: Self-Hostable Open-Source Alternative to botc.app

## 1. Goal

Build a proof of concept of an open-source, self-hostable web platform for running
**storyteller-driven social deduction games** (in the style of *Blood on the Clocktower*)
online — comparable to [botc.app](https://botc.app), but deployable by anyone with a
single `docker compose up`.

The MVP must let **one Storyteller and 5–20 players** play a full game end-to-end in the
browser: join a room, receive characters, go through nights and days, talk (built-in
voice chat), nominate, vote, and finish the game.

---

## 2. What botc.app offers (reference feature set)

| Area | botc.app feature | MVP? |
|---|---|---|
| Lobby | Public/private game list, join via link/code | ✅ (private via code/link) |
| Town square | Circular seating of players with tokens, alive/dead state, ghost vote | ✅ |
| Grimoire | Storyteller-only view: all roles, reminder tokens, drunk/poisoned markers | ✅ |
| Scripts | Select an edition or upload a custom script JSON | ✅ (JSON upload/URL, **100 % compatible** with botc.app / Script Tool format) |
| Role data | Official characters built into the app | ✅ via external **role library JSON** config — no role hard-coded |
| Role distribution | Storyteller assigns/randomises roles, players see only their own | ✅ |
| Night phase | Night order sheet, storyteller wakes players & shows info privately | ✅ (basic) |
| Day phase | Nominations, live clock-hand voting, vote tally, execution | ✅ |
| Voice chat | Built-in voice (town square + private whisper rooms, storyteller channel) | ✅ (audio only; video post-MVP) |
| Text chat | Public chat + private whispers | ✅ (basic) |
| Accounts | Login, profiles, history | ❌ (MVP: anonymous nickname + session token) |
| Spectators | Watch games | ❌ Phase 2 |
| Game log / history | Post-game reveal & stats | ⚠️ simple end-of-game reveal only |
| Mobile support | Responsive UI | ⚠️ basic responsive |
| Automation | Rules automation of abilities | ❌ (storyteller runs it manually, like the physical game) |

---

## 3. Legal / IP considerations (important!)

*Blood on the Clocktower* (name, character names, ability texts, artwork, logos) is
copyrighted / trademarked by **The Pandemonium Institute (TPI)**. botc.app is the
official, licensed product.

To stay safe as an open-source project:

- **Do not ship official artwork, logos, or the BotC name/branding.** Use a neutral
  project name and generic token visuals (coloured circles / icons / initials).
- Build a **generic "storyteller social deduction" engine**. Game content is provided via
  **script JSON files** (botc.app / Script Tool format) and **role library JSON files**
  that the operator / users load themselves. **No role is hard-coded in the code.**
- Ship only **original demo content** (e.g. a small homebrew "Demo Village" role library
  + script with self-written roles) in the repo. Official character data is **not**
  bundled; operators can mount their own role library (see section 5) and must follow
  TPI's [Community Created Content Policy](https://bloodontheclocktower.com/pages/community-created-content-policy).
- License: **MIT**. All dependencies must be MIT-compatible (permissive licenses such as
  MIT, BSD, ISC, Apache-2.0 — e.g. mediasoup is ISC, coturn is BSD-3-Clause). No copyleft code (GPL/AGPL)
  may be copied into the repo; check with a license checker in CI.
- Prior art for reference only (it is GPL-3.0, so **do not copy its code** into the MIT
  codebase):
  [bra1n/townsquare](https://github.com/bra1n/townsquare) (Vue, unmaintained).

---

## 4. Technical requirements

### Functional
1. Create a room → get a shareable code/link; creator becomes Storyteller.
2. Players join with a nickname; reconnect after refresh/disconnect (session token).
3. Storyteller loads a script (JSON file upload, paste or URL) in the **botc.app /
   Script Tool format**, sets seats, assigns/randomises roles. Roles referenced only by
   ID are resolved from the configured **role libraries** (section 5).
4. Server enforces **information hiding**: each client only receives the state it is
   allowed to see (players never receive other players' roles).
5. Phase control: Setup → First Night → Day → Night → … → Game Over.
6. Storyteller can: mark dead/alive, add reminder tokens, mark drunk/poisoned, send
   private info to a player ("you learn …" / show token), change roles mid-game.
7. Day: players nominate, storyteller opens a vote, the "clock hand" moves around the
   circle seat by seat, players raise/lower hands live; dead players have one ghost vote.
8. Public chat + private whisper between two players (visible to storyteller).
9. **Voice chat** (audio):
   - **Town square** channel: everyone hears everyone during the day.
   - **Private whisper rooms**: players can request/join a private voice conversation
     with one or more players; they leave the town square audio while inside.
   - **Storyteller channel**: storyteller can talk 1:1 to a player (e.g. at night) and
     can move players between channels, mute all, or force everyone back to the square.
   - **Night mode**: during night, players are muted/deafened except when the
     storyteller talks to them privately.
   - Push-to-talk and open-mic modes, per-user volume, speaking indicator on seat tokens.
10. End game → reveal all roles.

### Non-functional
- Real-time latency < 200 ms for state updates.
- Self-hosting: single `docker compose` file (app with embedded mediasoup SFU + coturn),
  no external SaaS
  required.
- Voice: < 300 ms mouth-to-ear latency, works behind NAT/corporate firewalls (TURN over
  TLS/443), up to ~20 participants per room.
- Works in modern desktop browsers; usable on mobile.
- In-memory game state + persistence (SQLite/Postgres) so games survive a server
  restart (nice-to-have for MVP).

---

## 5. Script & role library compatibility

### 5.1 Script format (input) — must be 100 % compatible
The reference is TPI's official JSON schema:
[`script-schema.json`](https://github.com/ThePandemoniumInstitute/botc-release/blob/main/script-schema.json)
(used by botc.app and the [Script Tool](https://script.bloodontheclocktower.com/)).
A script is an **array** (5–201 items) where each item is one of:

| Item type | Example | Handling |
|---|---|---|
| Official character ID (string) | `"washerwoman"` | Resolve from role library |
| Deprecated ID object | `{ "id": "imp" }` | Resolve from role library |
| `_meta` object | `{ "id": "_meta", "name": "…", "author": "…", "logo", "background", "almanac", "hideTitle", "bootlegger": [], "firstNight": [], "otherNight": [] }` | Script metadata, custom night order, bootlegger rules |
| Full (homebrew) character | `{ "id", "name", "team", "ability", "image", "edition", "flavor", "firstNight", "firstNightReminder", "otherNight", "otherNightReminder", "reminders", "remindersGlobal", "setup", "jinxes", "special" }` | Used as-is; missing optional fields filled from library if the ID exists there |

Requirements:
- The official schema has no license, so it is **not vendored**. Our Zod schemas are the
  source of truth (friendly error messages); `pnpm schema:fetch` downloads the official
  schema at a pinned commit into the git-ignored `.cache/` and an Ajv test checks that
  fixtures and exports validate against it (CI runs it).
- Support **all teams**: `townsfolk`, `outsider`, `minion`, `demon`, `traveller`,
  `fabled`, `loric`.
- `image` may be a string or an array (regular / flipped alignment; travellers:
  unaligned / good / evil).
- `_meta.firstNight` / `_meta.otherNight` arrays **override** numeric night order and
  may contain the special entries `dusk`, `minioninfo`, `demoninfo`, `dawn`.
- Render reminder markup used in official texts: `*BOLD*` and `:reminder:` icons.
- `jinxes` shown on the character sheet when both characters are on the script.
- **Lossless round-trip**: unknown/extra fields are preserved; the storyteller can
  export the script again and get a schema-valid file.
- Tolerant ID matching: normalise IDs (lowercase, strip non `[a-z0-9]`) so legacy IDs
  like `fortune_teller` or `Fortune Teller` match `fortuneteller`; plus explicit
  `aliases` from the library.
- Also accept legacy community formats (e.g. bra1n/townsquare `roles.json`, `traveler`
  spelling) via normalisation.

### 5.2 Role library config (no hard-coded roles)
All role knowledge lives in **role library JSON files** loaded at startup — the code only
knows the *schema*, never concrete characters. A library is either a plain array of full
character objects (same shape as a script character) or an object:

```jsonc
{
  "$schema": "./role-library.schema.json",
  "id": "my-official-roles",
  "name": "Official characters (operator provided)",
  "version": "2026-12-01",
  "priority": 10,                       // higher wins when IDs collide
  "imageBaseUrl": "https://assets.example/icons/", // optional, for relative image paths
  "editions": [ { "id": "tb", "name": "Trouble Brewing", "roles": ["washerwoman", "imp"] } ],
  "roles": [
    { "id": "washerwoman", "name": "Washerwoman", "team": "townsfolk", "edition": "tb",
      "ability": "…", "firstNight": 37, "firstNightReminder": "…", "reminders": ["Townsfolk", "Wrong"] }
  ],
  "nightOrderSpecials": [               // dusk / minioninfo / demoninfo / dawn are data too
    { "id": "minioninfo", "name": "Minion Info", "firstNight": 5, "firstNightReminder": "…" }
  ],
  "jinxes": [ { "a": "spy", "b": "magician", "reason": "…" } ],
  "aliases": { "fortune_teller": "fortuneteller" }
}
```

- **Sources** (merged in order, by `priority`):
  1. Bundled demo library (`config/roles/demo.json`, original content only)
  2. Operator libraries: every `*.json` in a mounted dir (`ROLE_LIBRARY_DIR`, default
     `/data/roles`) and/or URLs in `ROLE_LIBRARY_URLS`
  3. Per-room library uploaded by the storyteller (only for that game)
- **Resolution order for each script entry**: inline definition in script → room library
  → operator libraries → bundled demo. Inline fields override library fields
  (field-level merge).
- **Unknown IDs** never break loading: they become a placeholder role ("Unknown
  character `xyz`") with a warning, which the storyteller can still assign, rename or
  replace.
- **Editions** (`tb`, `bmr`, … or custom) come from library `editions`, so "select an
  edition instead of uploading a script" also works without hard-coding.
- **Game rules config** is data too: `config/rules/setup-table.json` (player count →
  townsfolk/outsider/minion/demon counts) and optional `config/rules/teams.json`
  (team labels, alignment, colours).
- Admin endpoint/CLI: `GET /api/roles` (merged library, with source per role) and
  `pnpm roles:validate <file>` to check a library against its schema.

### 5.3 `special` app-integration features
All `special` entries are parsed and preserved. MVP implements the simple ones; the rest
are shown to the storyteller as informational badges (handled manually):

| Type / name | MVP |
|---|---|
| `selection`: `bag-disabled`, `bag-duplicate`, `good-duplicate`, `evil-duplicate` | ✅ |
| `reminder`: `public` (public reminder tokens) | ✅ |
| `ability`: `ghost-votes`, `distribute-roles` | ✅ |
| `signal`: `card` (custom ST card), `grimoire` (send grimoire copy) | ✅ |
| `vote`: `hidden`, `multiplier` | ✅ |
| `reveal`: `replace-character` | ✅ |
| `ability`: `pointing`; `player`: `open-eyes`; `signal`: `player`; `time` / `global` modifiers | ⚠️ post-MVP (badge only) |

---

## 6. Proposed architecture & tech stack

```
┌──────────────────────┐        WebSocket (JSON msgs)       ┌─────────────────────────┐
│  Web client (SPA)    │  <──────────────────────────────>  │  Game server            │
│  React + TS          │        REST (create/join room)     │  Node.js + TS           │
│  - Town square       │                                     │  - Room manager         │
│  - Grimoire (ST)     │                                     │  - Game state machine   │
│  - Voting UI         │                                     │  - Visibility filter    │
│  - Chat + Voice UI   │      voice signaling via Socket.IO  │  - Voice channel mgr    │
└──────────┬───────────┘                                     │  - mediasoup SFU        │
           │                                                 │    (in-process workers) │
           ├──── WebRTC audio (direct UDP/TCP) ────────────> └──────┬──────────────────┘
           │                                                        │
           │ relay fallback (TURN)                                  │
           ▼                                                        ▼
┌──────────────────────────────────────┐                    SQLite / Postgres
│  coturn (TURN, UDP + TLS/443)        │
└──────────────────────────────────────┘
```

**Voice design:** the game server is the authority over who may hear/speak where. The
**mediasoup** SFU runs inside the game server process (one mediasoup `Router` per
game room). Each client has one send and one receive WebRTC transport; signaling
(transport/produce/consume) reuses the authenticated Socket.IO connection. Voice
channels (town square, whisper `w-<id>`, storyteller `st-<seatId>`) are a server-side
mapping: the server only creates `Consumer`s for producers in the same channel, and
pauses/closes producers and consumers when the phase changes or the storyteller mutes
or moves someone. Clients cannot pick a channel or receive audio the server did not
route to them. coturn provides TURN for clients behind restrictive NAT/firewalls,
using short-lived credentials issued by the server (TURN REST API / shared secret).

| Layer | Choice | Reason |
|---|---|---|
| Language | **TypeScript** everywhere | Shared types for game state & messages |
| Monorepo | **pnpm workspaces** (`apps/web`, `apps/server`, `packages/shared`) | Shared code, one build |
| Frontend | **React + Vite** (alt: SvelteKit) | Fast dev, large ecosystem |
| Styling | Tailwind CSS | Quick UI iteration |
| Real-time | **Socket.IO** (alt: plain `ws`) | Reconnect & rooms built in, self-hostable |
| Server | Node.js + **Fastify** | Lightweight HTTP + WS |
| Validation | **Zod** schemas in `packages/shared` (messages) + **Ajv** (scripts, role libraries); Ajv test against the fetched official `script-schema.json` | Exact compatibility with botc.app's schema |
| Persistence | **SQLite** (via Drizzle), Postgres optional | Zero-config self hosting |
| Voice | **mediasoup** v3 (SFU library, ISC) embedded in the server + `mediasoup-client` (ISC); **coturn** (BSD-3-Clause) for TURN | No separate media server; per-consumer routing gives exact server-side control of who hears whom; scales better than mesh WebRTC for 15–20 people |
| Testing | Vitest (unit), Playwright (multi-client E2E) | |
| Deployment | Dockerfile + `docker-compose.yml` (app incl. mediasoup, coturn, optional Caddy for TLS), server also serves built SPA | One-command deploy |

### Key design principles
- **Server-authoritative**: clients send *intents* (`nominate`, `raiseHand`,
  `assignRole`), server validates and broadcasts.
- **Per-client projections**: the server holds the full `GameState` and computes a
  `PlayerView` / `StorytellerView` for each socket. Never broadcast the full state.
- **Event log**: store game actions as events → enables reconnect, replay and an
  end-of-game log later.

---

## 7. Domain model (first draft)

```ts
// Mirrors the official script-schema.json — no concrete roles in code.
type Team = 'townsfolk' | 'outsider' | 'minion' | 'demon' | 'traveller' | 'fabled' | 'loric';

interface Special {
  type: 'selection' | 'ability' | 'signal' | 'vote' | 'reveal' | 'player' | 'reminder';
  name: string; value?: string | number;
  time?: 'pregame' | 'day' | 'night' | 'firstNight' | 'firstDay' | 'otherNight' | 'otherDay';
  global?: 'townsfolk' | 'outsider' | 'minion' | 'demon' | 'traveller' | 'dead';
}

interface Role {
  id: string; name: string; team: Team; ability: string;
  image?: string | string[]; edition?: string; flavor?: string;
  firstNight?: number; firstNightReminder?: string;
  otherNight?: number;  otherNightReminder?: string;
  reminders?: string[]; remindersGlobal?: string[]; setup?: boolean;
  jinxes?: { id: string; reason: string }[];
  special?: Special[];
  [extra: string]: unknown;            // preserved for lossless export
}

interface ScriptMeta {
  name: string; author?: string; logo?: string; background?: string; almanac?: string;
  hideTitle?: boolean; bootlegger?: string[];
  firstNight?: string[]; otherNight?: string[];   // may include dusk/minioninfo/demoninfo/dawn
}

interface ResolvedRole extends Role {
  source: 'inline' | 'room-library' | 'operator-library' | 'demo' | 'placeholder';
}

interface Script {
  raw: unknown[];                      // original upload, for export
  meta: ScriptMeta;
  roles: ResolvedRole[];
  warnings: string[];                  // unknown IDs, schema issues
}

interface RoleLibrary {
  id: string; name: string; version?: string; priority: number;
  imageBaseUrl?: string;
  editions?: { id: string; name: string; roles?: string[] }[];
  roles: Role[];
  nightOrderSpecials?: Role[];
  jinxes?: { a: string; b: string; reason: string }[];
  aliases?: Record<string, string>;
}

interface Seat {
  id: string; playerId?: string; name: string;
  roleId?: string;               // hidden from other players
  alive: boolean; ghostVoteUsed: boolean;
  reminders: string[];           // storyteller only
  drunkOrPoisoned?: boolean;     // storyteller only
}

type Phase = 'lobby' | 'setup' | 'night' | 'day' | 'ended';

interface Nomination {
  nominatorSeatId: string; nomineeSeatId: string;
  votes: Record<string, boolean>; // seatId -> hand raised
  clockPosition?: number; status: 'open' | 'voting' | 'closed';
}

interface GameState {
  roomCode: string; storytellerId: string;
  script?: Script; seats: Seat[];
  phase: Phase; dayNumber: number;
  nominations: Nomination[]; chat: ChatMessage[];
  voice: VoiceState;
}

interface VoiceChannel {
  id: string;                         // 'square' | `w-${id}` | `st-${seatId}`
  kind: 'square' | 'whisper' | 'storyteller';
  members: string[];                  // playerIds
}

interface VoiceState {
  channels: VoiceChannel[];
  nightMuted: boolean;                // players muted in square during night
  allowWhispers: boolean;             // storyteller can disable whispers
}
```

---

## 8. MVP scope

**In**
- Anonymous rooms with join code, reconnect
- Script JSON upload / paste / URL, fully compatible with the botc.app / Script Tool
  format (official schema), lossless export
- Role libraries as JSON config (operator dir/URLs + per-room upload), no hard-coded
  roles; bundled original demo library + script
- All teams incl. travellers, fabled & loric (travellers as seats, fabled/loric as
  grimoire tokens), jinxes, bootlegger rules, custom night order
- MVP subset of `special` features (section 5.3)
- Town square (circle) + storyteller grimoire
- Role assignment (manual + random using player-count distribution table)
- Night order list for storyteller; private "info" messages to players
- Nominations + live clock-hand voting + tally
- Public chat + whispers
- Built-in voice chat (audio): town square, private whisper rooms, storyteller 1:1,
  night muting, push-to-talk, speaking indicators
- Game end + role reveal
- Docker-based self-hosting (incl. mediasoup voice + coturn TURN)

**Out (post-MVP)**
- Video, screen sharing, noise suppression tuning, recording
- Accounts, OAuth, profiles, game history/stats
- Public lobby browser, spectators
- Remaining `special` features (`pointing`, `open-eyes`, `player` signals, `time` /
  `global` modifiers), automation of abilities
- i18n, theming, custom token art
- Horizontal scaling (Redis adapter)

---

## 9. Implementation plan (milestones)

### Milestone 0 — Project setup (≈1–2 days)
- [x] Choose project name (**Townsquare Engine**), add `README.md`, MIT `LICENSE`
- [x] Dependency license check in CI (`pnpm license:check` → `scripts/check-licenses.mjs`)
- [x] pnpm monorepo: `apps/web`, `apps/server`, `packages/shared`
- [x] TypeScript, ESLint, Prettier, Vitest config
- [x] CI (GitHub Actions): lint, typecheck, test, build, license check, Docker build + smoke test
- [x] Dockerfile + `docker-compose.yml` (skeleton)

### Milestone 1 — Rooms & real-time connection (≈2–3 days)
- [x] REST: `POST /api/rooms` (create, returns code + storyteller token), `GET /api/rooms/:code`,
      `POST /api/rooms/:code/join`
- [x] WebSocket (Socket.IO) connection authenticated with session token
- [x] Room manager (in-memory), player presence, reconnect handling, leave / kick
      (storyteller leaving closes the room)
- [x] Shared Zod schemas & typed Socket.IO events (`packages/shared`)
- [x] Web: landing page (create/join), join-by-link, lobby with player list

### Milestone 2 — Scripts, role libraries & setup (≈5–6 days)
- [x] Zod script schemas + `pnpm schema:fetch` (official schema at a pinned commit into
      `.cache/`, no upstream license) + Ajv compatibility test
- [x] `role-library.schema.json` generated from Zod (`pnpm schema:generate`) +
      `pnpm roles:validate`
- [x] Role library loader: bundled demo, `ROLE_LIBRARY_DIR`, `ROLE_LIBRARY_URLS`,
      per-room upload; priority merge, aliases, ID normalisation, `ROLE_LIBRARY_WATCH`
      reload
- [x] Script parser/resolver: strings, `{id}`, `_meta`, full characters; field-level
      merge with library; placeholders + warnings for unknown IDs
- [x] Night order builder: `_meta.firstNight/otherNight` override, else numeric
      `firstNight/otherNight`, incl. `nightOrderSpecials` (dusk, minion/demon info, dawn)
- [x] Script export (schema-valid, lossless round-trip)
- [x] Original demo library + script (21 self-written roles across all teams incl. a
      traveller, a fabled and a loric)
- [x] Storyteller: upload / paste / URL / pick edition, arrange seats, assign /
      randomise roles (respecting `selection` specials), add travellers & fabled/loric
- [x] Setup table from `config/rules/setup-table.json` (5–15 players; extra seats are
      travellers)
- [x] Visibility filter: players receive only their own role (travellers are public)

### Milestone 3 — Town square & grimoire UI (≈3–4 days)
- [x] Circular seating layout with tokens (generic visuals)
- [x] Player view: own role card, ability text, alive/dead state of everyone
- [x] Storyteller grimoire: all roles, reminder tokens, drunk/poisoned, kill/revive
- [x] Character sheet (script overview) available to all players: `_meta` logo/name/
      author, bootlegger rules, jinxes, almanac link, `*bold*` / `:reminder:` rendering
- [x] Token images from `image` (string/array, alignment flip) with generic fallback
- [x] Reminder tokens from `reminders` + `remindersGlobal`; `public` reminders visible
      to all

### Milestone 4 — Game flow: nights & days (≈3–4 days)
- [x] Phase state machine (setup → night → day → … → ended), day counter
- [x] Night order panel for storyteller (from the night order builder, with reminders)
- [x] Storyteller → player private info (text, "show role token", `card` and
      `grimoire` signals)
- [x] Specials: `ghost-votes`, `distribute-roles`, `hidden` & `multiplier` votes,
      `replace-character` at reveal
- [x] Day: nominations (each player nominates / is nominated at most once per day)
- [x] Voting: clock hand moves seat by seat, live hand raising, ghost votes, tally,
      "on the block" tracking, execution
- [x] End game: declare winner, reveal grimoire to all

### Milestone 5 — Text chat (≈1–2 days)
- [x] Public town chat (`chat:send`; pushed via `chat:message`, history via `chat:history`
      on every (re)connect, so it is not resent with each room state)
- [x] Private text whispers between participants; the storyteller sees who talks to whom
      and can read every whisper

### Milestone 6 � Voice chat (�5�7 days)
- [x] Add `mediasoup` to the server (one worker, one `Router` per room, Opus-only
      codecs); a single `WebRtcServer` port (`RTC_PORT`, UDP + TCP) with
      `RTC_ANNOUNCED_ADDRESS`, published in `docker-compose.yml`
- [x] Add coturn to `docker-compose.yml` (profile `turn`, shared secret via env); server
      issues short-lived TURN credentials with the voice join response
- [x] Voice signaling over Socket.IO (`voice:join` ? transports, `voice:ready`,
      `connectTransport`, `produce`, `setPaused`, `restartIce`, `leave`; consumers pushed
      via `voice:consumer` / `voice:consumerClosed`), only for authenticated room members
- [x] Voice channel manager in game state (square, whisper, storyteller channels);
      server creates consumers only between participants in the same channel
- [x] Client (`mediasoup-client`): one send + one receive transport per session;
      channel switches only change consumers (no reconnect), mic permission flow with
      listen-only fallback, device picker
- [x] Town square audio + speaking indicator on seat tokens (server-side
      `AudioLevelObserver`, filtered per listener)
- [x] Whisper rooms: invite ? accept ? move to private channel ? return to square
- [x] Storyteller controls: talk 1:1 (or to a group), move/mute players, "everyone back
      to square", disable whispers
- [x] Phase integration: auto-mute square at night (no consumers between players in the
      square), unmute at dawn
- [x] Push-to-talk (`V` key or hold button) and open-mic, per-user volume, self
      mute/deafen
- [x] Reconnect handling (rejoin voice after refresh / reconnect; channel membership lives
      on the server; ICE restart on transport failure; a second tab takes over voice)
- [x] Spike: mediasoup prebuilt worker on a glibc base image (`bookworm-slim`), integration
      tests with a real mediasoup worker validate the consumer-per-channel routing model
### Milestone 7 — Persistence, hardening & self-hosting (≈3 days)
- [ ] Persist game state/events to SQLite; restore on restart
- [ ] Room cleanup (TTL for inactive rooms, close mediasoup routers/transports), rate
      limiting, input validation
- [ ] Server serves the built SPA; env-based config (`PORT`, `DATABASE_URL`, `PUBLIC_URL`,
      `RTC_ANNOUNCED_ADDRESS`, `RTC_PORT`, `TURN_URLS`, `TURN_SECRET`,
      `ROLE_LIBRARY_DIR`,
      `ROLE_LIBRARY_URLS`)
- [ ] Compose mounts `./config/roles` → `/data/roles`; `docs/role-libraries.md`
      explains the format and how to provide official character data
- [ ] Production compose: TLS (Caddy), coturn with TURN/TLS on 443 (`turns:`), required
      UDP ports for mediasoup and coturn
- [ ] `docker compose up` works end-to-end; write `docs/self-hosting.md`
      (domain, ports, firewall, TURN notes)

### Milestone 8 — Testing & PoC demo (≈2–3 days)
- [ ] Unit tests: state machine, voting logic, visibility filter, voice permission
      rules (who may get a token for which channel)
- [ ] Compatibility test suite: fixture scripts exported from the Script Tool / botc.app
      (ID-only, `_meta` with night order, full homebrew, travellers/fabled/loric, jinxes,
      specials, legacy IDs) → parse, resolve, export, re-validate against official schema
- [ ] Guard test: no character IDs/names in source code (lint rule / grep in CI)
- [x] Multi-client integration tests (`pnpm test:integration`, `apps/server/test/integration`):
      a real server with Socket.IO clients for 1 storyteller + 5–6 players plays full games
      (good and evil wins, reconnects, permissions), checking every player view for leaks
- [ ] Playwright E2E: 1 storyteller + 5 players complete a game (fake media devices
      via `--use-fake-device-for-media-stream`)
- [ ] Voice load test: ~20 participants in one game (headless Chromium clients with
      fake audio via Playwright; measure server CPU and latency)
- [ ] Playtest with real people, collect feedback

**Total estimate: ~5–6 weeks for one developer.**

---

## 10. Post-MVP roadmap
1. Video, screen sharing, improved noise suppression for voice chat
2. Accounts (optional OAuth), game history & stats
3. Public lobby, spectators, storyteller hand-over
4. Remaining `special` features, role library management UI, more storyteller tools
   (automated night prompts)
5. Mobile-first UI polish, i18n, themes, custom token images
6. Scaling: Redis pub/sub adapter, multiple server instances

---

## 11. Risks & open questions
| Risk / question | Mitigation |
|---|---|
| IP / trademark issues with BotC content | Generic engine, no official assets or role data bundled, operator-supplied role libraries |
| Official schema evolves (new teams, specials) | Compatibility test against the official schema at a pinned commit (bump to update); unknown fields preserved; unknown specials shown as badges instead of failing |
| ID-only scripts unusable without a role library | Clear warnings + placeholders; docs on providing a library; per-room library upload |
| Voice chat complexity (WebRTC, NAT traversal) | Use the mediasoup SFU library (handles WebRTC/ICE/DTLS) + coturn instead of hand-rolled WebRTC; spike at start of Milestone 6. Fallback: Galene (MIT) as a standalone SFU |
| Self-hosters can't open UDP ports / no TLS domain | Document TURN over TLS/443 fallback; provide compose profile with Caddy auto-TLS |
| Voice info leaks (hearing private conversations) | Server-issued per-channel tokens only; server revokes/moves participants on channel change; tests for permission rules |
| Server resources for voice | Audio-only SFU is light (~20 users fine on 2 vCPU); document requirements |
| Information leaks via client state | Server-side per-client projections + tests asserting no hidden data in player payloads |
| Reconnect / state desync | Server-authoritative state, full snapshot on reconnect |
| Frontend framework choice | Decide in Milestone 0 (React recommended) |

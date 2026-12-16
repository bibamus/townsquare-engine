# Authentication and accounts

Status: future feature (post-MVP roadmap item 2).

Optional user accounts on top of the current anonymous play, so players can keep an
identity across games and devices and operators can restrict who may play.

## Current state

- Anonymous only: a player picks a nickname per room.
- Joining returns a random 32-byte **room session token**. It is held in memory on the server
  and in `localStorage` (`tse:session:<code>`) on the client, and authenticates the Socket.IO
  handshake. It is valid for one room only and lost on a server restart.
- No accounts, profiles or history; the room creator is the storyteller.

## Goals

- Anonymous play stays the default and always works for self-hosters who want zero setup.
- Self-hostable: no mandatory third-party identity provider.

## Planned

- [ ] Operator setting `AUTH_MODE`: `anonymous` (today), `optional` (log in or play
      anonymously), `required` (only logged-in users may create/join rooms)
- [ ] Login via generic **OpenID Connect**, so operators can plug in Keycloak, Authentik,
      Google, GitHub (via a proxy), etc.; configured via env (`OIDC_ISSUER`,
      `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`)
- [ ] Optional built-in local accounts (passkeys, or email + password) for instances
      without an identity provider
- [ ] Account session as an HTTP-only, `SameSite` cookie, separate from room session tokens;
      joining a room while logged in links the room session to the account
- [ ] Rejoin a running game from another device/browser when logged in
- [ ] Profile: display name, optional avatar (uploaded or generated, no official art),
      pronouns
- [ ] Room access controls for the storyteller: require login to join, invite-only, block
      list
- [ ] Storyteller hand-over between accounts (roadmap item 3)
- [ ] Operator admin role: list/close rooms, manage users
- [ ] Game history and stats per account (depends on persistence)

## Dependencies

- **Persistence** (roadmap item 6): accounts, profiles and history need a database (SQLite
  by default, Postgres optional).
- Room session tokens stay in-memory or move to the database together with game state.

## Security

- CSRF protection for cookie-authenticated REST endpoints; origin check on the Socket.IO
  handshake (already done for room tokens).
- Rate limiting on login and account endpoints; secure password hashing (argon2/scrypt)
  if local accounts are added.
- Session expiry and revocation (logout everywhere).
- Only MIT-compatible libraries (e.g. `openid-client`, `@fastify/cookie`); checked by
  `pnpm license:check`.
- Personal data: document what is stored, allow account deletion (GDPR).

## Open questions

- Local accounts at all, or OIDC only?
- Should game history ever be public (profiles), or only visible to the account owner?

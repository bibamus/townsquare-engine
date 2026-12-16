# Townsquare Engine

Open-source, self-hostable web platform for running **storyteller-driven social deduction
games** online — compatible with the botc.app / Script Tool script JSON format.

> **Status:** early proof of concept. See the [MVP plan](docs/mvp-plan.md).

## Repository layout

| Path              | Description                                     |
| ----------------- | ----------------------------------------------- |
| `apps/server`     | Game server (Node.js, Fastify)                  |
| `apps/web`        | Web client (React, Vite, Tailwind CSS)          |
| `packages/shared` | Shared types and helpers used by server and web |
| `docs`            | Project documentation                           |

## Development

Requirements: Node.js ≥ 22 and [pnpm](https://pnpm.io) (version pinned in `package.json`).

```sh
pnpm install
pnpm dev          # server on :3000, web on :5173 (proxies /api to the server)
```

| Command                 | Description                                                     |
| ----------------------- | --------------------------------------------------------------- |
| `pnpm build`            | Build all packages                                              |
| `pnpm test`             | Run all unit tests (Vitest)                                     |
| `pnpm test:integration` | Run multi-client integration tests against a real server        |
| `pnpm lint`             | Lint with ESLint                                                |
| `pnpm typecheck`        | Type-check all packages                                         |
| `pnpm format`           | Format with Prettier (`format:check` to verify)                 |
| `pnpm license:check`    | Ensure production dependencies are MIT-compatible               |
| `pnpm start`            | Start the built server (set `WEB_DIST_DIR` to serve the client) |
| `pnpm roles:validate`   | Validate role library files (default: `config/roles`)           |
| `pnpm schema:fetch`     | Download the official script schema for compatibility tests     |
| `pnpm schema:generate`  | Regenerate `config/schemas/role-library.schema.json`            |

## Scripts and role libraries

Scripts in the botc.app / Script Tool JSON format can be loaded by the storyteller (upload,
paste or URL). Character definitions that a script only references by ID come from **role
libraries** – JSON files provided by the operator. No character is hard-coded in the
application; the repository only ships an original demo library (`config/roles/demo.json`).

See [docs/role-libraries.md](docs/role-libraries.md) for the format and configuration.

## Self-hosting

```sh
cp .env.example .env   # optional
docker compose up -d --build
```

The app is then available on <http://localhost:3000>. Health check: `GET /api/health`.
Put role library files into `./data/roles/` (mounted read-only at `/data/roles`).

Voice chat needs the media port `40000` (UDP and TCP) reachable and `PUBLIC_URL` or
`RTC_ANNOUNCED_ADDRESS` set to the server's public address; an optional coturn relay is
included (`docker compose --profile turn up -d`). See [docs/voice.md](docs/voice.md).

For a public server with HTTPS (bundled Caddy), TURN over TLS on port 443, firewall rules and
limits, see [docs/self-hosting.md](docs/self-hosting.md).

## License

[MIT](LICENSE). Only MIT-compatible dependencies are allowed (checked in CI).

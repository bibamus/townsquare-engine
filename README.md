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

| Command              | Description                                                     |
| -------------------- | --------------------------------------------------------------- |
| `pnpm build`         | Build all packages                                              |
| `pnpm test`          | Run all unit tests (Vitest)                                     |
| `pnpm lint`          | Lint with ESLint                                                |
| `pnpm typecheck`     | Type-check all packages                                         |
| `pnpm format`        | Format with Prettier (`format:check` to verify)                 |
| `pnpm license:check` | Ensure production dependencies are MIT-compatible               |
| `pnpm start`         | Start the built server (set `WEB_DIST_DIR` to serve the client) |

## Self-hosting

```sh
cp .env.example .env   # optional
docker compose up -d --build
```

The app is then available on <http://localhost:3000>. Health check: `GET /api/health`.

## License

[MIT](LICENSE). Only MIT-compatible dependencies are allowed (checked in CI).

# Automated testing

Status: future feature (moved out of MVP Milestone 8).

Broaden automated test coverage beyond the current unit and multi-client integration tests,
so game logic, script compatibility, voice permissions and full games in a real browser are
verified in CI.

## Already in place

- [x] Multi-client integration tests (`pnpm test:integration`, `apps/server/test/integration`):
      a real server with Socket.IO clients for 1 storyteller + 5–6 players plays full games
      (good and evil wins, reconnects, permissions), checking every player view for leaks

## Planned

- [ ] Unit tests: state machine, voting logic, visibility filter, voice permission
      rules (who may get a token for which channel)
- [ ] Compatibility test suite: fixture scripts exported from the Script Tool / botc.app
      (ID-only, `_meta` with night order, full homebrew, travellers/fabled/loric, jinxes,
      specials, legacy IDs) → parse, resolve, export, re-validate against official schema
- [ ] Guard test: no character IDs/names in source code (lint rule / grep in CI)
- [ ] Playwright E2E: 1 storyteller + 5 players complete a game (fake media devices
      via `--use-fake-device-for-media-stream`)
- [ ] Voice load test: ~20 participants in one game (headless Chromium clients with
      fake audio via Playwright; measure server CPU and latency)

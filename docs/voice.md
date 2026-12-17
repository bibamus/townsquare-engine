# Voice chat

Voice runs inside the Townsquare server: a [mediasoup](https://mediasoup.org) SFU (ISC
license) forwards Opus audio (and optional camera video, see [features/video.md](features/video.md))
between browsers. Who hears whom is decided on the server from
the voice channels in the game state, so a player can never receive audio they are not
allowed to hear.

## Channels

| Channel                 | Who is in it                                      | Notes                                     |
| ----------------------- | ------------------------------------------------- | ----------------------------------------- |
| Town square             | Everyone by default                               | Open day and night                        |
| Storyteller             | Players the storyteller talks to privately        | Opened by "Talk privately" / closed by "Release"; closes when the storyteller leaves it |
| Private call (`call-…`) | Participants who accepted a private call request, and the storyteller if they join | Between players: not possible at night and can be turned off by the storyteller. Calls with the storyteller are always possible |

A *private call* is voice; a *whisper* is a text message to one participant (see the chat).

- The storyteller hears and can be heard in their own channel (the square by default) and
  sees speaking indicators for everyone.
- Players see speaking indicators only for people they can hear.
- Private call membership is public (everyone sees who walked away to talk), content is not.
- Players request a private call by clicking another player's seat on the town square.
  While in a call, the same menu invites that player into your call.
  The seat menu (or the voice panel) also accepts, declines or cancels pending requests.
  The storyteller has no seat, so players click the storyteller's tile in the top left corner
  for the same menu.
- The voice panel lists only private calls and the storyteller channel with their members,
  not the town square.
- The storyteller can invite players, be invited and accept, and join any open call directly
  with **Join** in the voice panel. The per-player controls (talk privately, mute, move,
  request or answer a private call) are in the grimoire panel of the selected seat.
- At night the square stays open so players can keep talking. Private calls between players
  are not possible, and every call closes when night falls. The storyteller can still pull
  players into their own channel or start a call with them.
- The storyteller can mute players, move them between channels, send everyone back to the
  square and allow or forbid private calls and video. A mute silences the microphone, not the
  camera.

## Client controls

- Everyone in a room is in voice: the client joins automatically when connected and rejoins
  (with backoff) after errors. Microphone access is asked for on join; without a microphone you
  can still listen.
- **Push to talk** (default): hold `V` (ignored while typing) or the "Hold to talk" button
  in the voice panel. **Always on** transmits continuously. Pick the mode in **Settings**
  (gear button in the room toolbar). The choice and per-player volumes are remembered.
  Per-player volume sliders are in the **Players** dialog.
- **Mute**, **Deafen** and **Camera** are buttons in the room toolbar (top right); deafening
  also mutes the microphone, and unmuting undeafens. **Settings** has microphone, speaker
  (where the browser supports it) and camera selection.
- **Camera** (off by default), if the server and the
  storyteller allow video. Cameras appear above the seats and, in private channels, as larger
  tiles.
- A participant can only be connected once: opening the room in a second tab ends the first
  tab's session (it can take over again with "Use this tab").

## Configuration

| Variable                | Default   | Description                                                      |
| ----------------------- | --------- | ---------------------------------------------------------------- |
| `VOICE_ENABLED`         | `true`    | `false` disables voice (channels still exist, no audio)          |
| `RTC_ANNOUNCED_ADDRESS` | –         | Public IP or hostname clients use to reach the media port; defaults to the `PUBLIC_URL` host. Hostnames are resolved to an IP at startup (browsers ignore hostname ICE candidates) |
| `RTC_PORT`              | `40000`   | Single port for all media, **UDP and TCP**                       |
| `RTC_LISTEN_IP`         | `0.0.0.0` | Local bind address                                               |
| `TURN_URLS`             | –         | Comma-separated `stun:` / `turn:` / `turns:` URLs sent to clients |
| `TURN_SECRET`           | –         | coturn `static-auth-secret`; enables time-limited credentials    |
| `TURN_TTL`              | `43200`   | TURN credential lifetime in seconds (max. 7 days)                |
| `VIDEO_ENABLED`         | `true`    | `false` disables camera video (voice stays on)                   |
| `VIDEO_MAX_BITRATE`     | `900`     | Upload cap per camera in kbit/s, shared by the simulcast layers  |

Without an announced address the server announces `127.0.0.1`, which only works when
the browser runs on the same machine (local development). If the media server can't start,
the app keeps running without voice and logs a warning.

## Self-hosting

See [self-hosting.md](self-hosting.md) for a complete public deployment (HTTPS, TURN over
TLS on port 443, firewall). In short:

1. Open `RTC_PORT` (UDP and TCP) in the firewall; `docker-compose.yml` publishes it.
2. Set `PUBLIC_URL` (or `RTC_ANNOUNCED_ADDRESS`) in `.env` so the server announces its public
   address.
3. Browsers only allow microphone access on `https://` (or `localhost`), so put the app
   behind a TLS reverse proxy (the bundled Caddy, profile `tls`) for anything but local testing.

Most players connect directly to the media port. For players behind strict NATs or
firewalls that block UDP, run the bundled coturn relay:

```sh
# .env
TURN_SECRET=a-long-random-string
TURN_URLS=turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp
# With the tls profile and TURN_DOMAIN=turn.example.com, also add:
#   turns:turn.example.com:443?transport=tcp
# Only if the host itself is behind NAT:
# TURN_EXTRA_ARGS=--external-ip=203.0.113.10

docker compose --profile turn up -d
```

coturn uses host networking and needs `3478` (UDP + TCP) and the relay range
`49160-49200/udp` open. The app derives per-player credentials from `TURN_SECRET` (coturn
REST API scheme), so no static TURN passwords reach the browser.

## Development

`pnpm install` downloads a prebuilt mediasoup worker (glibc on Linux, plus macOS and
Windows). Voice works out of the box on `http://localhost:5173`. Integration tests in
`apps/server/test/integration/voice.test.ts` and `voice-video.test.ts` run against a real
worker.

The Docker image always compiles the worker from source
(`MEDIASOUP_SKIP_WORKER_PREBUILT_DOWNLOAD=1`): mediasoup picks prebuilt binaries by the build
host's kernel version, which says nothing about the image's libc.

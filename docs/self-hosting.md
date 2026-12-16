# Self-hosting

Townsquare Engine runs as a single container. A public deployment adds two optional Compose
profiles from `docker-compose.yml`:

| Service  | Profile | Purpose                                                                      |
| -------- | ------- | ---------------------------------------------------------------------------- |
| `app`    | –       | Web client, REST API, Socket.IO and the voice media server (mediasoup)      |
| `caddy`  | `tls`   | HTTPS with automatic Let's Encrypt certificates; TURN over TLS on port 443   |
| `coturn` | `turn`  | TURN relay for players whose network blocks direct WebRTC media              |

All state is held in memory. Restarting the app closes every room (see the roadmap in
[mvp-plan.md](mvp-plan.md) for persistence).

## Requirements

- A Linux host with Docker and Docker Compose v2 (Podman with `podman compose` works too).
- A public IPv4 address (IPv6 optional).
- Two DNS names pointing to the host, e.g. `example.com` for the app and
  `turn.example.com` for TURN. Both need an `A` (and optionally `AAAA`) record.

## Ports and firewall

| Port          | Protocol  | Used by | Purpose                                                    |
| ------------- | --------- | ------- | ---------------------------------------------------------- |
| `80`          | TCP       | caddy   | ACME HTTP challenge, redirect to HTTPS                      |
| `443`         | TCP + UDP | caddy   | HTTPS (UDP: HTTP/3), TURN over TLS (`turns:`, by SNI)       |
| `40000`       | UDP + TCP | app     | Voice and video media (`RTC_PORT`)                          |
| `3478`        | UDP + TCP | coturn  | TURN / STUN                                                 |
| `49160-49200` | UDP       | coturn  | TURN relay ports                                            |

The app port (`3000`) stays private: with `HTTP_BIND_ADDRESS=127.0.0.1` it is only
published on the loopback interface, where Caddy (host networking) reaches it.

## Setup

```sh
git clone https://github.com/bibamus/townsquare-engine.git
cd townsquare-engine
cp .env.example .env
```

Edit `.env`:

```sh
COMPOSE_PROFILES=tls,turn
PUBLIC_URL=https://example.com
TURN_DOMAIN=turn.example.com
TRUST_PROXY=loopback,uniquelocal
HTTP_BIND_ADDRESS=127.0.0.1

# Voice: announced automatically from PUBLIC_URL; set an IP if the name resolves elsewhere.
# RTC_ANNOUNCED_ADDRESS=203.0.113.10
TURN_SECRET=a-long-random-string   # e.g. openssl rand -hex 32
TURN_URLS=turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp,turns:turn.example.com:443?transport=tcp
# Only if the host itself is behind NAT (e.g. some cloud providers):
# TURN_EXTRA_ARGS=--external-ip=203.0.113.10
```

Start everything:

```sh
docker compose up -d --build
docker compose logs -f
```

Caddy obtains certificates for `PUBLIC_URL` and `TURN_DOMAIN` on first start; port 80 and
443 must be reachable from the internet for that. Open `https://example.com` and create a
room. `GET /api/health` returns `{"status":"ok", …}`.

### Without the bundled proxy

Leave out the `tls` profile if you already run a reverse proxy. Forward HTTP **and
WebSocket** traffic to the app port, set `PUBLIC_URL` to the public origin and `TRUST_PROXY`
to the proxy's address so rate limits apply per client. Browsers only allow microphone access
on `https://` (or `localhost`). Without Caddy, TURN over TLS needs its own setup (e.g. coturn
with certificates on port 5349); plain `turn:` URLs on 3478 keep working.

## TURN notes

- Most players connect directly to the media port. TURN helps players behind strict NATs;
  `turns:` on port 443 also gets through firewalls that only allow HTTPS.
- Caddy decrypts TLS connections whose SNI is `TURN_DOMAIN` and forwards them to coturn's
  plain TCP listener on `127.0.0.1:3478`. All other TLS connections on 443 are HTTPS.
- Credentials are derived per player from `TURN_SECRET` and expire after `TURN_TTL`; no static
  passwords reach the browser.
- coturn refuses to relay to private address ranges and loopback.
- The relay range `49160-49200` allows a few dozen relayed players at once. Widen it in
  `docker-compose.yml` (`--min-port` / `--max-port`) and the firewall for larger servers.

## Bandwidth

Voice needs little bandwidth (~40 kbit/s per listener and speaker). Camera video is much
heavier: a full town square of 20 players with cameras on sends roughly 40 Mbit/s from the
server and receives up to 20 × `VIDEO_MAX_BITRATE` (default 900 kbit/s). Set
`VIDEO_ENABLED=false` or lower `VIDEO_MAX_BITRATE` on small hosts; see
[features/video.md](features/video.md).

## Role libraries

Put role library JSON files into `./data/roles/` (mounted read-only at `/data/roles`), or
set `ROLE_LIBRARY_URLS`. See [role-libraries.md](role-libraries.md).

## Limits

| Variable                            | Default | Description                                        |
| ----------------------------------- | ------- | -------------------------------------------------- |
| `ROOM_IDLE_TIMEOUT`                 | `3600`  | Seconds until a room nobody is connected to closes |
| `ROOM_MAX_AGE`                      | `86400` | Seconds until any room closes                      |
| `MAX_ROOMS`                         | `500`   | Open rooms; further creations get `SERVER_FULL`    |
| `MAX_PLAYERS`                       | `20`    | Players per room, excluding the storyteller        |
| `RATE_LIMIT_ENABLED`                | `true`  | `false` disables all rate limits                   |
| `RATE_LIMIT_API_PER_MINUTE`         | `300`   | `/api` requests per client IP                      |
| `RATE_LIMIT_CREATE_ROOM_PER_MINUTE` | `10`    | Room creations per client IP                       |
| `RATE_LIMIT_JOIN_ROOM_PER_MINUTE`   | `60`    | Room joins per client IP                           |

Socket events are limited per connection (bursts of 60, 20 per second; chat messages and
voice invites 10, then 1 per second). Closed rooms also release their voice media resources.

## Updating

```sh
git pull
docker compose up -d --build
```

Running games are lost on restart, so update between sessions.

## Troubleshooting

- **Caddy can't get a certificate:** check DNS for both names and that ports 80/443 are open.
  `docker compose logs caddy` shows the ACME errors.
- **The page loads but stays "connecting":** the proxy doesn't forward WebSockets, or
  `PUBLIC_URL` doesn't match the address in the browser (connections from other origins
  are rejected).
- **No audio or video between players:** `RTC_PORT` (UDP and TCP) is blocked, or the announced address
  is wrong; check the `RTC_ANNOUNCED_ADDRESS` warning in the app log. Configure TURN for
  players on restrictive networks.
- **Everyone is rate limited at once:** `TRUST_PROXY` is missing, so all requests appear to
  come from the proxy.

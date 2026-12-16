# Caddy with the layer4 plugin, so HTTPS and TURN over TLS can share TCP port 443.
ARG CADDY_VERSION=2.11

FROM caddy:${CADDY_VERSION}-builder AS builder
# caddy-l4 has no releases; pin a commit (bump together with CADDY_VERSION).
ARG CADDY_L4_VERSION=83261eddca6a4a20bcdb8790f6393d9e6f140abf
RUN xcaddy build --with github.com/mholt/caddy-l4@${CADDY_L4_VERSION}

FROM caddy:${CADDY_VERSION}
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
COPY Caddyfile /etc/caddy/Caddyfile

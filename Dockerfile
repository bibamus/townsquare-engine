# syntax=docker/dockerfile:1

ARG NODE_VERSION=24
ARG PNPM_VERSION=12.29.0

# Debian (glibc): mediasoup ships prebuilt media workers for glibc only.
FROM node:${NODE_VERSION}-bookworm-slim AS base
ARG PNPM_VERSION
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /app

# Workspace manifests only, so dependency layers are cached independently of source changes.
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

FROM manifests AS build
# Only TypeScript is compiled here; skip the mediasoup worker (built in prod-deps).
ENV MEDIASOUP_WORKER_BIN=/nonexistent
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM manifests AS prod-deps
# Compile the mediasoup worker (voice) from source: its prebuilt binaries are selected by the
# build host's kernel, not this image's libc, so they may not run here.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pip build-essential ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV MEDIASOUP_SKIP_WORKER_PREBUILT_DOWNLOAD=1 \
    PIP_BREAK_SYSTEM_PACKAGES=1
RUN pnpm install --frozen-lockfile --prod --filter "@townsquare/server..."

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    WEB_DIST_DIR=/app/apps/web/dist \
    CONFIG_DIR=/app/config \
    RTC_PORT=40000
WORKDIR /app
COPY --from=prod-deps /app ./
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/dist apps/web/dist
# Bundled demo role library and rules; operator libraries are mounted at ROLE_LIBRARY_DIR.
COPY config config
USER node
# HTTP + WebSocket, and WebRTC media (voice) on UDP and TCP.
EXPOSE 3000 40000/udp 40000/tcp
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "apps/server/dist/index.js"]

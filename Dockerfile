# syntax=docker/dockerfile:1
#
# Minimal image for prerequisite P1 (ticket 03, ADR-0008 §4): the walking skeleton on
# Node bookworm-slim with Chromium, FFmpeg, better-sqlite3 and the Remotion project.
# Build for Oracle A1 with deploy/smoke-arm64.sh. NODE_VERSION=26 is the forward check
# (plan §4: CI also tries Node 26).
ARG NODE_VERSION=24

# --- build: compile native modules (better-sqlite3) for the target architecture ---
FROM node:${NODE_VERSION}-bookworm-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
# better-sqlite3 ships prebuilt binaries but loads build/Release first, so compile it here
# for this Node ABI and architecture (plan §4) and drop the prebuilds. The headers come from
# this Node image instead of a download, which also avoids node-gyp's header fetch hanging
# under QEMU emulation. The check fails the build unless the compiled addon is the one used.
ENV npm_config_nodedir=/usr/local
RUN npm ci --omit=dev --no-audit --no-fund \
 && npm run --prefix node_modules/better-sqlite3 build-release \
 && rm -rf node_modules/better-sqlite3/prebuilds \
 && node -e "new (require('better-sqlite3'))(':memory:').prepare('select 1').get(); \
      const addon = Object.keys(require.cache).find((k) => k.endsWith('.node')) ?? 'none'; \
      if (!addon.includes('/build/Release/')) throw new Error('better-sqlite3 loaded ' + addon); \
      console.log('better-sqlite3 addon:', addon)"

# --- runtime ---
FROM node:${NODE_VERSION}-bookworm-slim AS runtime
# Package list of plan §4. The render uses only the fonts bundled from node_modules (plan §9);
# the system fonts are a fallback for anything else Chromium draws.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium ffmpeg python3 python3-pip sqlite3 fonts-liberation fonts-noto-color-emoji ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Chromium flags live only in the image; on Windows they stay empty (ADR-0008 §3).
ENV NODE_ENV=production \
    TZ=UTC \
    CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium \
    CHROMIUM_FLAGS="--no-sandbox --disable-gpu --disable-dev-shm-usage" \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    FFPROBE_PATH=/usr/bin/ffprobe \
    REMOTION_BUNDLE_DIR=/app/remotion-bundle \
    DATA_DIR=/data
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json tsconfig.json ./
COPY --chown=node:node remotion ./remotion
# Music, SFX and assets/LICENSES.md (plan §8, ADR-0006); run-once refuses to start without them.
COPY --chown=node:node assets ./assets
COPY --chown=node:node src ./src
# Bundle Remotion once with the image and reuse it (plan §9).
RUN node --import tsx src/cli/bin.ts bundle-remotion \
 && chown -R node:node "$REMOTION_BUNDLE_DIR"
# DATA_DIR belongs in a named volume, never a bind mount from a Windows drive (ADR-0008 §2).
RUN mkdir /data && chown node:node /data
USER node
ENTRYPOINT ["node", "--import", "tsx", "src/cli/bin.ts"]
CMD ["smoke"]

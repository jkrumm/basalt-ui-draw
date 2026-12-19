# syntax=docker/dockerfile:1
# The server and the web build over a folder, or (DRAW_MODE=hosted) over Postgres. Build from the repo root: make image

FROM oven/bun:1.4.3-alpine AS base
WORKDIR /app

# A checkout under a strict umask holds 0600 files, which the runtime user could not read.
FROM base AS source
COPY . .
RUN chmod -R a+rX .

# The manifests alone, so a source change reuses the installs below.
FROM base AS manifests
COPY --from=source /app ./
RUN mkdir /manifests && tar -cf - package.json bun.lock bunfig.toml */*/package.json | tar -xf - -C /manifests

FROM base AS build
COPY --from=manifests /manifests ./
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile --ignore-scripts
COPY --from=source /app ./
RUN bun run --cwd packages/basalt-ui-draw build
# apps/web may not exist yet: without it the server answers the API alone.
RUN if [ -f apps/web/package.json ]; then bun run --cwd apps/web build; fi && mkdir -p apps/web/dist

# The package's optional peers are the editor's (React, Excalidraw): the server needs none of them. Hoisted, so the
# package's Elysia routes find the server's own Elysia.
FROM base AS deps
COPY --from=manifests /manifests ./
RUN --mount=type=cache,target=/root/.bun/install/cache \
  bun install --frozen-lockfile --ignore-scripts --production --omit=peer --linker=hoisted --filter basalt-ui-draw-server

FROM base
ENV NODE_ENV=production APP_ENV=prod HOST=0.0.0.0 PORT=3000 DRAW_TRUST_NETWORK=1 DRAW_DIR=/data WEB_DIR=/app/apps/web/dist
ARG GIT_SHA=unknown
ENV GIT_SHA=$GIT_SHA
COPY --from=deps /app/node_modules node_modules
COPY --from=manifests /manifests/packages/basalt-ui-draw/package.json packages/basalt-ui-draw/
COPY --from=manifests /manifests/apps/server/package.json apps/server/
COPY --from=build /app/packages/basalt-ui-draw/dist packages/basalt-ui-draw/dist
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=source /app/apps/server/src apps/server/src
COPY --from=source /app/apps/server/drizzle apps/server/drizzle
RUN mkdir /data && chown bun:bun /data
USER bun
EXPOSE 3000
STOPSIGNAL SIGTERM
CMD ["bun", "apps/server/src/main.ts"]

# syntax=docker/dockerfile:1
# Build from the repository root: docker build -f apps/api/Dockerfile .

FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
# Fetch dependencies from the lockfile alone so this layer is cached across source changes.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch --frozen-lockfile
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --filter "@agova/api..."
# tsup bundles all dependencies into dist (see apps/api/tsup.config.ts).
RUN pnpm --filter @agova/db db:generate && pnpm --filter @agova/api build
RUN mkdir /out && cp -R apps/api/dist /out/dist && echo '{"type":"module"}' > /out/package.json
# sharp stays outside the bundle (ADR-0018): copy it with the packages next to it in pnpm's store,
# which are its dependencies and the native library for this platform, as the lockfile installed
# them. -L copies the files the links point to.
RUN mkdir /out/node_modules \
    && cp -RL "$(dirname "$(readlink -f apps/api/node_modules/sharp)")/." /out/node_modules/ \
    && rm -rf /out/node_modules/@types

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
ENV NODE_OPTIONS=--enable-source-maps
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]

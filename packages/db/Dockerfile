# syntax=docker/dockerfile:1
# Applies the database migrations in production (ADR-0008), sets the API's and the backups'
# database logins (deploy/db/migrate.sh), then exits.
# Build from the repository root: docker build -f packages/db/Dockerfile .
# The API image leaves the Prisma CLI out on purpose (it is large); this image carries it instead.

FROM node:22-alpine
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV PRISMA_HIDE_UPDATE_MESSAGE=1
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch --frozen-lockfile
COPY packages/config packages/config
COPY packages/db packages/db
COPY --chmod=755 deploy/db/migrate.sh /usr/local/bin/migrate.sh
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --offline --filter "@agova/db" \
    && chown -R node:node /repo
USER node
WORKDIR /repo/packages/db
# DATABASE_URL and the two login passwords come from the environment; nothing else is read.
CMD ["migrate.sh"]

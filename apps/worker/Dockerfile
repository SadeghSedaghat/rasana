# syntax=docker/dockerfile:1.7
# Rasana background worker image. Build context = repository root:
#   docker build -f apps/worker/Dockerfile -t rasana-worker .

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @rasana/worker... --filter @rasana/shared...

FROM deps AS build
COPY packages/shared packages/shared
COPY apps/worker apps/worker
RUN pnpm --filter @rasana/shared build \
 && pnpm --filter @rasana/shared exec prisma generate \
 && pnpm --filter @rasana/worker build \
 && pnpm --filter @rasana/worker deploy --prod --legacy /out/worker \
 && pnpm --filter @rasana/shared deploy --prod --legacy /out/shared \
 && mkdir -p /out/worker/node_modules/@rasana && rm -rf /out/worker/node_modules/@rasana/shared && ln -s /out/shared /out/worker/node_modules/@rasana/shared

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/* \
 && groupadd -r rasana && useradd -r -g rasana -m rasana
WORKDIR /app
COPY --from=build --chown=rasana:rasana /out/worker ./
COPY --from=build --chown=rasana:rasana /out/shared /out/shared
USER rasana
STOPSIGNAL SIGTERM
CMD ["node", "dist/main.js"]

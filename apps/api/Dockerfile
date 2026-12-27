# syntax=docker/dockerfile:1.7
# Rasana API image. Build context = repository root:
#   docker build -f apps/api/Dockerfile -t rasana-api .

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

# --- Dependencies (workspace-aware install) ---
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @rasana/api... --filter @rasana/shared...

# --- Build ---
FROM deps AS build
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @rasana/shared build \
 && pnpm --filter @rasana/shared exec prisma generate \
 && pnpm --filter @rasana/api exec nest build \
 && pnpm --filter @rasana/api deploy --prod --legacy /out/api \
 && pnpm --filter @rasana/shared deploy --prod --legacy /out/shared \
 && mkdir -p /out/api/node_modules/@rasana && rm -rf /out/api/node_modules/@rasana/shared && ln -s /out/shared /out/api/node_modules/@rasana/shared

# --- Runtime ---
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl curl && rm -rf /var/lib/apt/lists/* \
 && groupadd -r rasana && useradd -r -g rasana -m rasana
WORKDIR /app
COPY --from=build --chown=rasana:rasana /out/api ./
COPY --from=build --chown=rasana:rasana /out/shared /out/shared
RUN mkdir -p /app/var/uploads /app/var/mail-outbox && chown -R rasana:rasana /app/var
USER rasana
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 CMD curl -fsS http://127.0.0.1:4000/api/v1/health/ready || exit 1
# Graceful shutdown: SIGTERM triggers Nest shutdown hooks (HTTP drain, Prisma, Redis, queues).
STOPSIGNAL SIGTERM
CMD ["node", "dist/main.js"]

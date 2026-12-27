# syntax=docker/dockerfile:1.7
# Rasana web image (Next.js). Build context = repository root:
#   docker build -f apps/web/Dockerfile --build-arg API_INTERNAL_URL=http://api:4000 -t rasana-web .
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @rasana/web...

FROM deps AS build
ARG API_INTERNAL_URL=http://api:4000
ENV API_INTERNAL_URL=${API_INTERNAL_URL}
COPY apps/web apps/web
RUN pnpm --filter @rasana/web build

FROM base AS runtime
ENV NODE_ENV=production
RUN groupadd -r rasana && useradd -r -g rasana -m rasana
WORKDIR /app
COPY --from=build --chown=rasana:rasana /repo/apps/web/.next ./.next
COPY --from=build --chown=rasana:rasana /repo/apps/web/node_modules ./node_modules
COPY --from=build --chown=rasana:rasana /repo/apps/web/package.json ./package.json
COPY --from=build --chown=rasana:rasana /repo/apps/web/next.config.ts ./next.config.ts
COPY --from=build --chown=rasana:rasana /repo/apps/web/public ./public
USER rasana
EXPOSE 3000
STOPSIGNAL SIGTERM
CMD ["node_modules/.bin/next", "start", "-p", "3000"]

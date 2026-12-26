# One lockfile and one workspace install, identical to development and CI.
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=true
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ openssl && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
COPY mobile/package.json mobile/package.json
COPY backend/prisma backend/prisma
RUN npm ci
COPY backend backend
COPY frontend frontend
RUN npm run prisma:generate --workspace=backend && npm run build

# Only what the running server needs: its production dependencies, the Prisma
# CLI (it applies migrations at container startup) and the generated client.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ openssl && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
COPY mobile/package.json mobile/package.json
COPY backend/prisma backend/prisma
RUN npm ci --omit=dev --workspace=backend --include-workspace-root=false \
 && node node_modules/prisma/build/index.js generate --schema backend/prisma/schema.prisma \
 && mkdir -p backend/node_modules && npm cache clean --force

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOME=/home/node \
    DATABASE_URL=file:/app/data/ourss.db DIGEST_ENABLED=false FEATURES=social,export
RUN apt-get update && apt-get install -y --no-install-recommends openssl sqlite3 tini ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/backend/package.json ./backend/package.json
COPY --from=deps /app/backend/node_modules ./backend/node_modules
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/backend/prisma ./backend/prisma
COPY --from=build /app/frontend/dist ./frontend/dist
COPY deploy ./deploy
RUN mkdir -p /app/data /app/backend/uploads && chown -R node:node /app/data /app/backend/uploads && chmod +x /app/deploy/container-entrypoint.sh
ARG APP_VERSION=1.4.0
ENV APP_VERSION=$APP_VERSION
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:3000/readyz',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--", "/app/deploy/container-entrypoint.sh"]
CMD ["node", "backend/dist/index.js"]

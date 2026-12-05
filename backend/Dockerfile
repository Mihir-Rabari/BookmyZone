# Built and smoke-tested with rootless podman in the authoring sandbox (BLOCKERS.md B-001, FINAL_VERIFICATION.md).
# Not built with Docker/BuildKit and not pushed to any registry.
FROM node:22-alpine AS build
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json backend/tsconfig.build.json backend/nest-cli.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S bmz && adduser -S bmz -G bmz \
 && apk add --no-cache postgresql17-client \
 && mkdir -p /data/exports /data/backups && chown -R bmz:bmz /data
COPY --from=build --chown=bmz:bmz /app/node_modules ./node_modules
COPY --from=build --chown=bmz:bmz /app/dist ./dist
COPY --chown=bmz:bmz backend/drizzle ./drizzle
COPY --chown=bmz:bmz backend/package.json ./package.json
COPY --chown=bmz:bmz backend/scripts/migrate-dist.cjs backend/scripts/backup.mjs backend/scripts/backup-lib.mjs backend/scripts/restore-rehearsal.mjs ./scripts/
ENV EXPORT_DIR=/data/exports BACKUP_DIR=/data/backups
USER bmz
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3001/health/live || exit 1
CMD ["node", "dist/main.js"]

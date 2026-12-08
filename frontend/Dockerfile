# syntax=docker/dockerfile:1
#
# Admin frontend image: three stages, Next.js standalone output, non root runtime, real adapter only.
# NOT BUILT in the sandbox that wrote it (the container daemon is unusable there). The steps were replayed on a glibc
# host with host Node, not on node:22-alpine (native SWC and libc are untested there), see IMPLEMENTATION_PROGRESS.md. Build with:  docker build -t bmz-admin-frontend frontend
#
# The browser calls /api/v1 and /api/auth on its own origin. Put a reverse proxy in front that sends /api/* to the
# backend and everything else to this container (docs/backend/deployment.md in the bmz-backend repository, not in this one). Do not rely on Next rewrites for that:
# see BLOCKERS.md B-013.

ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    BMZ_STANDALONE=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NEXT_PUBLIC_API_MODE is deliberately unset: next.config.ts refuses a production build with the mock adapter, and
# check:bundle fails the image build if mock code reached the bundle anyway.
RUN npm run build && npm run check:bundle

FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
RUN addgroup -S -g 1001 app && adduser -S -u 1001 -G app app
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]

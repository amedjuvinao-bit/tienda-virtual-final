# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS dependencies
WORKDIR /app/services/saas
COPY services/saas/package.json services/saas/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS runtime
ENV NODE_ENV=production PORT=10000
WORKDIR /app/services/saas
COPY --from=dependencies /app/services/saas/node_modules ./node_modules
COPY services/saas/package.json ./package.json
COPY services/saas/src/ ./src/
COPY services/saas/scripts/ ./scripts/
COPY shared/saas/ /app/shared/saas/
USER node
EXPOSE 10000
STOPSIGNAL SIGTERM
CMD ["node", "src/server.js"]

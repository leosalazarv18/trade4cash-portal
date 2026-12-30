# Trade4Ca$h: demo broker website and client portal. Simulated money only.
#
# Stage 1 installs the dev tools, runs every check (lint, types, tests with coverage), then drops the dev tools.
# Stage 2 holds only what runs: server.js, src/, public/, package.json and the pruned node_modules.

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run check
RUN npm prune --omit=dev


FROM node:22-slim
ENV NODE_ENV=production \
    PORT=3000 \
    DB_FILE=/app/data/trade4cash.db
WORKDIR /app

# App files stay owned by root, so the server cannot change its own code; only /app/data is writable.
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server.js ./
COPY --from=build /app/src ./src
COPY --from=build /app/public ./public
RUN mkdir -p /app/data && chown node:node /app/data

USER node
EXPOSE 3000

# The image has no curl; node's built-in fetch does the check.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Same as before Docker: the seed (re)creates the demo admin and client and prints their new passwords to the log,
# then the server starts. exec makes node replace the shell, so node is PID 1 and receives SIGTERM from docker stop
# or Render, and the graceful shutdown runs.
CMD ["sh", "-c", "node --disable-warning=ExperimentalWarning src/seed.js && exec node --disable-warning=ExperimentalWarning server.js"]

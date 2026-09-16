# Production image for DigitalOcean App Platform (and any Docker host).
# Serves the Vite build and the Express API on one PORT (default 8080).
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
# App Platform often has broken IPv6 to api.openai.com; Node then hangs until the
# gateway 504s. Prefer A records so POST /session fails fast instead of hanging.
ENV NODE_OPTIONS=--dns-result-order=ipv4first

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm ci --omit=dev

COPY --from=build /app/server ./server
COPY --from=build /app/web/dist ./web/dist

EXPOSE 8080
RUN chown -R node:node /app
USER node
CMD ["npm", "run", "start", "-w", "server"]

# Stage 1: Build
# Pinned because --aot and --trim are experimental: test the image after an upgrade
FROM oven/bun:1.5.0 AS build

WORKDIR /app

# Install dependencies
COPY package.json bun.lock* ./
RUN bun install --frozen-lockfile

# Build the CSS, the frontend assets and the executable
COPY . .
RUN bun run build

# Stage 2: Runtime. Only glibc, CA certificates and time zones: no shell, no package manager
FROM gcr.io/distroless/base-nossl-debian13

WORKDIR /app

COPY --from=build /app/dist/server ./server
COPY --from=build /app/public ./public

ENV NODE_ENV=production
ENV PORT=3000
ENV DATABASE_PATH=/app/data/chores.db

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["/app/server", "healthcheck"]

ENTRYPOINT ["/app/server"]

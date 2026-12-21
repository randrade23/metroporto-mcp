# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS build
WORKDIR /repo
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# Pin pnpm to the version in package.json's "packageManager".
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
RUN corepack enable && corepack install
COPY packages/api/package.json packages/api/
COPY packages/mcp/package.json packages/mcp/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY tsconfig.base.json ./
COPY packages packages
RUN pnpm -r build
# Self-contained, production-only trees: package.json + dist + node_modules (pnpm 10 needs inject-workspace-packages
# or --legacy for `deploy`; there are no workspace deps here, so --legacy is the plain behaviour).
RUN pnpm --filter @metroporto-mcp/api deploy --legacy --prod /out/api \
 && pnpm --filter @metroporto-mcp/mcp deploy --legacy --prod /out/mcp

FROM gcr.io/distroless/nodejs22-debian12:nonroot AS api
LABEL org.opencontainers.image.title="metroporto-mcp-api" \
      org.opencontainers.image.description="REST API over the Metro do Porto GTFS timetable (backend of metroporto-mcp)" \
      org.opencontainers.image.source="https://github.com/randrade23/metroporto-mcp" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /out/api/package.json ./
COPY --from=build --chown=nonroot:nonroot /out/api/node_modules ./node_modules
COPY --from=build --chown=nonroot:nonroot /out/api/dist ./dist
# The dataset is tiny (about 64k stop_times: some 4.4 MB of heap per loaded feed), so a 256 MiB container is plenty (see
# "Memory" in the README); the heap is kept well below that to leave room for buffers and the runtime.
# Override with NODE_OPTIONS for a different limit.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8789 NODE_OPTIONS=--max-old-space-size=160
EXPOSE 8789
CMD ["dist/server.js"]

FROM gcr.io/distroless/nodejs22-debian12:nonroot AS server
LABEL org.opencontainers.image.title="metroporto-mcp-server" \
      org.opencontainers.image.description="MCP server (Streamable HTTP) for Metro do Porto; needs METRO_API_URL" \
      org.opencontainers.image.source="https://github.com/randrade23/metroporto-mcp" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /out/mcp/package.json ./
COPY --from=build --chown=nonroot:nonroot /out/mcp/node_modules ./node_modules
COPY --from=build --chown=nonroot:nonroot /out/mcp/dist ./dist
# For a 128 to 192 MiB container.
ENV NODE_ENV=production MCP_TRANSPORT=http MCP_HTTP_HOST=0.0.0.0 MCP_HTTP_PORT=8796 MCP_READONLY=1 NODE_OPTIONS=--max-old-space-size=80
EXPOSE 8796
CMD ["dist/index.js"]

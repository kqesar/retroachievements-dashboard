# syntax=docker/dockerfile:1

FROM node:26-alpine AS build
WORKDIR /app
# Node 25+ no longer bundles Corepack, so it is installed explicitly, pinned, and
# then reads the exact pnpm version from `packageManager` in package.json.
RUN npm install -g corepack@0.36.0 && corepack enable

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
# The root `prepare` script runs husky, which has no business in an image build
# and is absent from this filtered install; ignoring scripts also keeps any
# transitive dependency from executing code here.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile --filter '@ra-dashboard/web...' --ignore-scripts

COPY apps/web apps/web
# Vite compiles the shared schemas into the bundle, so the sources must be here
# before the build, not just their manifest.
COPY packages/contracts packages/contracts
RUN pnpm --filter @ra-dashboard/web build


# Alpine's nginx package carries the brotli module, which the official
# nginx:alpine image does not. Building on alpine directly is both lighter and
# the only way to get a real `brotli_static on`.
FROM alpine:3.24 AS runtime
RUN apk add --no-cache nginx nginx-mod-http-brotli

COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/nginx.conf
COPY apps/web/security-headers.conf /etc/nginx/security-headers.conf

# nginx needs a writable prefix even when serving only static files.
RUN mkdir -p /tmp/client_body && chown -R nginx:nginx /usr/share/nginx/html /tmp
USER nginx

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ >/dev/null 2>&1 || exit 1

CMD ["nginx", "-g", "daemon off;"]

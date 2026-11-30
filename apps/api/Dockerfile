# syntax=docker/dockerfile:1
#
# Node 26 is the current Active LTS. No native module is compiled here: the
# database goes through Node's built-in `node:sqlite` and Argon2 ships prebuilt
# musl binaries, so python3/make/g++ never enter the image.

FROM node:26-alpine AS deps
WORKDIR /app
# Node 25+ no longer bundles Corepack, so it is installed explicitly, pinned, and
# then reads the exact pnpm version from `packageManager` in package.json.
RUN npm install -g corepack@0.36.0 && corepack enable

# Manifests first, so a source-only change reuses the install layer.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/api/package.json apps/api/
# The workspace link is resolved at install time, so the manifest must already
# be here — pnpm fails on a missing local dependency, not silently.
COPY packages/contracts/package.json packages/contracts/
# --ignore-scripts is required, not merely prudent: the root `prepare` script
# runs husky, a devDependency that --prod does not install. It also stops any
# transitive dependency from executing code during the image build.
# Nothing here needs a postinstall — Argon2 ships prebuilt musl binaries.
#
# The trailing `...` on the filter pulls in the workspace packages the API
# depends on. Without it pnpm selects @ra-dashboard/api alone, contracts never
# gets its own node_modules, and the image starts fine right up to the first
# import of zod from the shared schemas.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile --filter '@ra-dashboard/api...' --prod --ignore-scripts


FROM node:26-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=3000 \
    DATABASE_PATH=/data/dashboard.sqlite \
    # V8 must start collecting before the 256 MB container limit triggers an
    # OOM kill, otherwise the process dies instead of reclaiming.
    NODE_OPTIONS=--max-old-space-size=192

COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=deps /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY apps/api/package.json ./apps/api/
COPY apps/api/src ./apps/api/src
# Shipped as TypeScript source: `apps/api/node_modules/@ra-dashboard/contracts`
# is a symlink pointing here, and Node strips the types on the way in. The real
# path stays outside node_modules, which is what makes that legal.
COPY packages/contracts ./packages/contracts

# The volume is the only writable path; the rest of the filesystem is mounted
# read-only by compose.
RUN mkdir -p /data && chown -R node:node /data /app
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

WORKDIR /app/apps/api
# Type stripping is native in Node 26, so the TypeScript sources run directly.
CMD ["node", "src/server.ts"]

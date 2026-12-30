# The API, in a container.
#
# The build is in two stages so that the image that runs carries neither
# the compiler nor the packages the build needed. The image that runs
# holds the API, the shared package it imports, and the production
# dependencies of both.
#
# The log goes to stdout and the container runtime collects it. The
# runtime's log driver rotates at 10 MB and keeps five files, which is
# set in the compose file rather than here, because the rotation belongs
# to the runtime's configuration and not to the image.

# ---------------------------------------------------------------------------
# The build
# ---------------------------------------------------------------------------
FROM node:20-alpine AS build

WORKDIR /app

# The manifests first, so that a change to the source does not install
# the dependencies again.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

RUN npm ci

COPY packages/shared packages/shared
COPY apps/api apps/api

RUN npm run build --workspace @iqz-kb/shared \
  && npm run build --workspace @iqz-kb/api

# ---------------------------------------------------------------------------
# The runtime
# ---------------------------------------------------------------------------
FROM node:20-alpine AS runtime

WORKDIR /app

# The runtime dependencies only: the compiler and the test tooling are
# not needed to serve a request.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

RUN npm ci --omit=dev --ignore-scripts \
  && npm cache clean --force

COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist

# The API reads its configuration from the environment and nothing else.
# The migrations are run separately, by the operator or by a job, and
# never by the process that serves the requests: a container that
# migrates on its way up will migrate twice when two of them start at
# once.
ENV NODE_ENV=production

# The process writes to stdout, and the runtime collects it. It runs as
# a user that owns nothing it does not have to.
USER node

EXPOSE 3000

CMD ["node", "apps/api/dist/main.js"]

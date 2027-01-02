# The API, in a container.
#
# The build is in two stages so that the image that runs carries neither
# the compiler nor the packages the build needed. The image that runs
# holds the API and the production dependencies of it.
#
# The log goes to stdout and the container runtime collects it. The
# runtime's log driver rotates at 10 MB and keeps five files, which is
# set in the compose file rather than here, because the rotation belongs
# to the runtime's configuration and not to the image.

# ---------------------------------------------------------------------------
# The build
# ---------------------------------------------------------------------------
#
# The runtime is Node 24 rather than Node 20 because Node 20 has been
# out of support since April 2026, and Prisma 7 asks for Node 20.19, or
# 22.12, or 24 and above.

FROM node:24-alpine AS build

WORKDIR /app

# The manifest first, so that a change to the source does not install the
# dependencies again.
COPY package.json package-lock.json ./

# The schema and the configuration of the Prisma CLI are copied before the
# install rather than after it, because the manifest carries a postinstall
# that generates the client, and the postinstall runs at the end of the
# install. The generator needs the schema to be there: an install that
# runs without it fails on the postinstall and not on the install, which
# is a confusing way to be told that the layer is wrong.
#
# The Prisma engines are fetched by an install script of their own, and
# the scripts are left enabled here so that the engines are fetched in
# this layer, which is cached, rather than in the layer that runs the
# generator, which is thrown away every time the source changes.
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY prisma.config.ts ./

RUN npm ci --no-audit --no-fund

COPY . .

# The Prisma client is generated from the schema. It is a build step like
# any other: the schema is the source and the client is what the
# application imports.
#
# The install above already generated it, from the schema that was copied
# first. This run is against the final source, and it makes the step
# explicit rather than a side effect of the install.
RUN npm run db:generate

RUN npm run build

# ---------------------------------------------------------------------------
# The runtime
# ---------------------------------------------------------------------------
FROM node:24-alpine AS runtime

WORKDIR /app

# The init program is installed here, while the build is still root. It
# is the first process in the container, and it starts the API as its
# child. Node as the first process would still answer SIGTERM, but it
# would not be there to reap what the process leaves behind, and a
# container that leaves processes behind stops cleanly only by accident.
RUN apk add --no-cache dumb-init

# The runtime dependencies only: the compiler and the test tooling are
# not needed to serve a request.
#
# The scripts are skipped here because the only script that matters, the
# postinstall that generates the Prisma client, is run in the build and
# its result is copied in below. Running it again would need the schema
# and the CLI, and the CLI is a development dependency that this stage
# does not have.
COPY package.json package-lock.json ./

RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
  && npm cache clean --force

# The generated Prisma client.
#
# Prisma's client package is a thin wrapper; the part that knows the
# schema is generated into `node_modules/.prisma`, and it is generated
# rather than published, so it has to be copied in. It is copied after
# `npm ci`, which empties `node_modules` and fills it again.
COPY --from=build /app/node_modules/.prisma node_modules/.prisma

COPY --from=build /app/dist dist

# The API reads its configuration from the environment and nothing else.
# The migrations are run separately, by the operator or by a job, and
# never by the process that serves the requests: a container that
# migrates on its way up will migrate twice when two of them start at
# once.
ENV NODE_ENV=production

# The port the API listens on. The compose file sets it as well, and the
# health check below reads it rather than repeating it.
ENV API_PORT=3000

# The process writes to stdout, and the runtime collects it. It runs as
# a user that owns nothing it does not have to.
USER node

# The container stops on SIGTERM, and the process is given the time it
# needs to finish the request it is serving.
STOPSIGNAL SIGTERM

# The health check is the liveness route, not the readiness route: a
# container whose database is down is still running, and restarting it
# would not make the database come back.
#
# The port comes from the environment, because the operator is allowed to
# change it, and a health check that asked for a port the API is not
# listening on would report a healthy container as broken.
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.API_PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

EXPOSE 3000

ENTRYPOINT ["dumb-init", "--"]

CMD ["node", "dist/main.js"]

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
FROM node:20-alpine AS build

WORKDIR /app

# The manifest first, so that a change to the source does not install the
# dependencies again.
COPY package.json package-lock.json ./

RUN npm ci

COPY . .

# The Prisma client is generated from the schema. It is a build step like
# any other: the schema is the source and the client is what the
# application imports.
RUN npm run db:generate

RUN npm run build

# ---------------------------------------------------------------------------
# The runtime
# ---------------------------------------------------------------------------
FROM node:20-alpine AS runtime

WORKDIR /app

# The runtime dependencies only: the compiler and the test tooling are
# not needed to serve a request.
COPY package.json package-lock.json ./

RUN npm ci --omit=dev --ignore-scripts \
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

# The process writes to stdout, and the runtime collects it. It runs as
# a user that owns nothing it does not have to.
USER node

EXPOSE 3000

CMD ["node", "dist/main.js"]

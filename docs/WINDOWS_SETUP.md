# Setting IQZ KB up on a new Windows machine

For a machine that already has **PostgreSQL** and **Node.js** installed. No
Docker is needed: PostgreSQL is the one service IQZ KB genuinely needs, and
the two others (Keycloak, MinIO) run as ordinary programs.

Every command below is PowerShell, and every command is run from the
repository root unless it says otherwise.

---

## What has to be on the machine

| Thing | Version | Check it with | Needed for |
|---|---|---|---|
| Node.js | 20.11 or newer (22 LTS recommended) | `node -v` | Both apps |
| PostgreSQL | 16 or newer. The Docker stack runs 16; 18 is what the current development machine runs | `npm run db:info` | The database |
| A JDK | 17 or newer | `java -version` | Keycloak, if it runs on this machine |
| Git | any | `git --version` | Getting the code |

**The PostgreSQL command line client is not needed.** `psql` is not on the
path on every Windows installation, and every step below is done with the
npm scripts instead, which talk to the server with the `pg` driver the
application already uses.

### Your PostgreSQL, which is not this machine's

Every command below is written with `postgres` / `postgres` on
`localhost:5432`. Those are the defaults of a PostgreSQL that has just been
installed and nothing else. Your machine has its own superuser, with its
own name, its own password, and possibly its own host and port.

Fill these in once:

| What | The default written below | Where it comes from |
|---|---|---|
| Superuser name | `postgres` | what you typed into the installer |
| Superuser password | `postgres` | what you typed into the installer |
| Host | `localhost` | `localhost` unless the server is elsewhere |
| Port | `5432` | `5432` unless the server says otherwise |

The scripts read the connection from one variable, so this is the only
place the values have to be set:

```powershell
$env:DB_ADMIN_URL = "postgres://<superuser>:<password>@<host>:5432/postgres"
```

Set it in every window that runs a setup script, or set it once for the
machine:

```powershell
setx DB_ADMIN_URL "postgres://<superuser>:<password>@<host>:5432/postgres"
```

The scripts also read it from `backend/.env`, as `DB_ADMIN_URL`, so a
checkout can carry it.

The ports the stack uses:

| Port | What |
|---|---|
| 5432 | PostgreSQL |
| 8080 | Keycloak |
| 3000 | The API |
| 5173 | The SPA |
| 9000 / 9001 | MinIO, for attachments (optional) |

**You do not need to install the Nest CLI globally.** The project carries
`@nestjs/cli` as a dev dependency, so `npm run dev` uses the copy in
`node_modules` and a global install of anything is neither needed nor read.

If a port is already taken on the machine, find out what has it before
starting anything:

```powershell
netstat -ano | findstr :5432
```

---

## 1. Get the code

```powershell
cd C:\src
git clone <the repository URL> iqz-kb
cd iqz-kb
```

---

## 2. Install

```powershell
cd backend
npm install
cd ..

cd frontend
npm install
cd ..
```

The backend install runs `prisma generate`, which writes the client the
application imports. It needs no database and no environment file.

---

## 3. PostgreSQL

### 3.1 The service, and the superuser password

The Windows installer registers PostgreSQL as a service. Start it, if it is
not running already:

```powershell
Get-Service postgresql*
Start-Service postgresql-x64-18
```

The service name carries the version, so read it from `Get-Service` rather
than typing it.

The superuser is the role the installer created, and its password is
whatever was typed into the installer. Set `DB_ADMIN_URL` as above and the
scripts use it; nothing else has to be changed.

If the password has been forgotten, it can be set to a known one, from
`backend\`, with the old password in the connection and the new one in the
environment:

```powershell
cd backend
$env:DB_ADMIN_URL = "postgres://<superuser>:<the old password>@<host>:5432/postgres"
$env:DB_SUPERUSER_PASSWORD = "<the new password>"
npm run db:set-superuser-password
```

The new password is read from the environment rather than from an argument,
so it does not end up in the shell history, and the script never prints it.

### 3.2 The database and its two roles

The application does not connect as the superuser. It connects as `iqz_app`,
which owns nothing and is not a superuser, so every Row Level Security
policy applies to it. A superuser skips those policies, and the rules that
keep one client's drafts out of another developer's view would never fire.

The roles are created by a script, which is idempotent, so running it twice
is safe. The backend is installed in step 2, so this can be run straight
away.

```powershell
cd backend
npm run db:create
```

The script reads `DB_ADMIN_URL` from the environment, and it is idempotent.
Without it, it assumes `postgres` / `postgres` on `localhost:5432`.

It creates the `iqz_kb` database and the `iqz_app` and `iqz_identity`
roles, and it says what it did. It also prints the three lines to put in
`backend/.env`, with your own host, port and superuser name in them and
the password left out.

The same work is in `infra/setup/postgres-bootstrap.sql`, which is what the
Docker stack runs; it is here for the case where the PostgreSQL CLI is on
the path and you would rather apply it by hand:

```powershell
psql -U <superuser> -h <host> -f infra\setup\postgres-bootstrap.sql
```

### 3.3 Look at what you have

The same scripts answer the questions about the server, so there is nothing
to install to ask them:

```powershell
cd backend
npm run db:info
```

It prints the server version, the databases, and whether the two roles the
application expects are there. It reads and writes nothing.

### 3.4 What the three connections are

| Connection | Who it is | Why |
|---|---|---|
| `DATABASE_URL` | `iqz_app` | The application at runtime. Not a superuser, so the RLS policies apply. |
| `DATABASE_MIGRATION_URL` | your superuser | The migrations. They create the extensions, the tables, the policies and the roles, which the application role may not do. |
| `IDENTITY_DATABASE_URL` | `iqz_identity` | Resolving a principal means reading the user row before the application knows who the caller is, which the RLS policies on `users` deliberately block. This role carries `BYPASSRLS` and is granted on three tables only. |

`npm run db:create` prints these three lines with your own values in them.
The password is the one thing it leaves out.

### 3.5 The scripts that do the database work

Everything the PostgreSQL command line client would be used for is a script
in `backend/`, so the client does not have to be installed:

| Script | What it does |
|---|---|
| `npm run db:info` | The server version, the databases, and whether the roles the application expects are there. Reads only. |
| `npm run db:create` | Creates the `iqz_kb` database and the `iqz_app` and `iqz_identity` roles. |
| `npm run db:create-keycloak` | Creates the database Keycloak keeps its realm in. |
| `npm run db:set-superuser-password` | Sets the superuser's password to a known value. |
| `npm run db:migrate` | Applies the migrations. |
| `npm run db:seed` | Writes the seeded data. |

All of them connect as the superuser, and all of them read
`DB_ADMIN_URL` from the environment.

---

## 4. The environment files

```powershell
copy backend\.env.example backend\.env
copy frontend\.env.example frontend\.env
```

Then set the values in `backend\.env`:

```dotenv
DATABASE_URL=postgres://iqz_app:iqz_app_dev@<host>:5432/iqz_kb
DATABASE_MIGRATION_URL=postgres://<your superuser>:<your password>@<host>:5432/iqz_kb
IDENTITY_DATABASE_URL=postgres://iqz_identity:iqz_identity_dev@<host>:5432/iqz_kb

KEYCLOAK_BASE_URL=http://localhost:8080
KEYCLOAK_REALM=dev-realm
KEYCLOAK_CLIENT_ID=iqz-kb-web
KEYCLOAK_EXPECTED_AUDIENCE=iqz-kb-web
```

The three database lines are the ones `npm run db:create` printed, with your
own host, port and superuser in them. Paste them from there rather than
from this document, so the password in the file is the one that works.

A password with a `@` or a `/` in it has to be written as `%40` and `%2F`
in the URL, because the URL is read as a URL.

And in `frontend\.env`:

```dotenv
VITE_KEYCLOAK_URL=http://localhost:8080
VITE_KEYCLOAK_REALM=dev-realm
VITE_KEYCLOAK_CLIENT_ID=iqz-kb-web
```

Three things about these values:

**The realm name has to be the same in both files.** The SPA signs in against
Keycloak itself and the API checks the tokens that come back, so a mismatch
between the two files is a sign-in that appears to work and then fails on
every request. `dev-realm` is the realm in
`infra/docker/keycloak/realm-export.json`, which is what step 6.3 imports. If
the client was added to a realm of your own instead, that name goes in both
files.

**`KEYCLOAK_EXPECTED_AUDIENCE` has to match the `aud` claim** in the access
token. If sign-in appears to work and every API call is answered with a 401,
that is the thing to check: decode the access token and read `aud`.

**The migration connection is the superuser**, and it is the only one that
is. The application connects as `iqz_app`, which owns nothing, so every Row
Level Security policy applies to it.

---

## 5. Migrate and seed

The schema and the data:

```powershell
cd backend
npm run db:migrate
npm run db:seed
cd ..
```

`db:migrate` applies the two migrations in `backend/prisma/migrations`. The
first one is the baseline: it creates the tables, the three extensions
(`pg_trgm`, `uuid-ossp`, `pgcrypto`), the 74 Row Level Security policies and
the functions and triggers. It runs as the superuser, because the
application role may not do any of that. The Prisma CLI reads the URL from
`DATABASE_MIGRATION_URL`, so the password has to be in that line.

`db:seed` writes two clients, some projects, the curated tags and four
articles that exercise the search paths. Both scripts are safe to run again:
the seed upserts on the slug, so it does not double the rows.

### 5.1 The simulated corpus

Four articles prove that the search works. They say nothing about how the
pages behave with a thousand rows in them, so there is a second seed that
generates a corpus instead:

```powershell
cd backend
npm run db:seed:perf
cd ..
```

What it writes, by default:

| | Default |
|---|---|
| Articles | 1,200, drawn from 30 problem archetypes |
| Clients / projects | 12 / 25 |
| Developers | 25, spread across roles |
| Tags | 103, including auto-extracted error codes |
| Code blocks | ~3,600, in 3 to 5 languages |
| Verifications | ~3,700, with a realistic success rate spread |
| Comments | ~1,050, including threaded replies |
| Search history | 2,500, a third of which found nothing |

Every generated article has a real stack trace, a real root cause and a
multi-block fix, so the search paths are exercised rather than bypassed: a
pasted stack trace still matches by fingerprint, with the line numbers
stripped.

It takes a while. To try it smaller first:

```powershell
npm run db:seed:perf -- --articles=200 --comments=100 --searches=200
```

The size is set with flags, and the same set with environment variables:

| Flag | Variable | Default |
|---|---|---|
| `--articles=` | `PERF_ARTICLES` | 1200 |
| `--comments=` | `PERF_COMMENTS` | 900 |
| `--searches=` | `PERF_SEARCHES` | 2500 |
| `--bookmarks=` | `PERF_BOOKMARKS` | 400 |
| `--seed=` | `PERF_SEED` | 20241124 |
| `--reset=false` | `PERF_RESET` | true |

The same seed produces the same corpus, so a colleague can be given a
number and see the same data.

**Everything it creates is marked, so it can be taken away again** without
touching the hand-written seed: the clients, projects and articles have a
slug that begins with `perf-`, the users have a `perf-` subject, and the
generated tags record the generator as their creator.

Running it again replaces the corpus rather than adding to it, in both
modes. The slugs come from the archetype and the index, so a second run
writes the same ones: the rows of the previous run are removed first and
their children go with them. The default `--reset=true` removes the whole
previous corpus; `--reset=false` replaces only the rows this run writes and
leaves the rest alone.

The developers it creates do not exist in Keycloak, so they cannot sign in.
The articles, comments and tags they wrote are all there to be read,
searched and browsed, which is what the corpus is for. Sign in as
`dev@iqz.test` to see them.

---

## 6. Keycloak

The API authenticates against Keycloak, so it has to be running before the
app is useful. On Windows it runs as an ordinary program: a JDK and a zip.

### 6.1 Install

1. Install a JDK 17 or newer (Temurin 21 is a good choice).
2. Download Keycloak 26.x and unpack it, say to `C:\tools\keycloak`. The
   Docker stack runs 26.0, so that is the version to match.
3. Point `JAVA_HOME` at the JDK if it is not on the path already:

```powershell
$env:JAVA_HOME = "C:\Program Files\Eclipse Adoptium\jdk-21"
$env:Path += ";$env:JAVA_HOME\bin"
java -version
```

### 6.2 Give it a database

Keycloak started with `start-dev` keeps its realm in memory, and **the realm
is lost when the process stops**. That is the single most common way to lose
an afternoon here: everything is set up, Keycloak is restarted, and the realm
is empty. Give it a database in PostgreSQL.

Create it with the same script style as the rest of the setup, from
`backend\`:

```powershell
cd backend
npm run db:create-keycloak
```

It creates the `iqz_keycloak` database if it is not there, and it prints the
values to point Keycloak at. It needs the superuser, so set `DB_ADMIN_URL`
first if your superuser is not `postgres` / `postgres` on `localhost:5432`.

Then, in the window that will run Keycloak:

```powershell
$env:KC_DB = "postgres"
$env:KC_DB_URL = "jdbc:postgresql://localhost:5432/iqz_keycloak"
$env:KC_DB_USERNAME = "postgres"
$env:KC_DB_PASSWORD = "postgres"
$env:KC_BOOTSTRAP_ADMIN_USERNAME = "admin"
$env:KC_BOOTSTRAP_ADMIN_PASSWORD = "admin"
$env:KC_HOSTNAME = "http://localhost:8080"
$env:KC_HTTP_ENABLED = "true"
$env:KC_WEB_ORIGINS = "http://localhost:5173"
```

`KC_BOOTSTRAP_ADMIN_USERNAME` and `KC_BOOTSTRAP_ADMIN_PASSWORD` are the
master realm's administrator, which is a different account from the four
application users. These values are for a development machine; a real one
gets its own.

These variables are set in the session, so they have to be set again in
every window that starts Keycloak. To make them permanent, use `setx`:

```powershell
setx KC_DB postgres
setx KC_DB_URL "jdbc:postgresql://localhost:5432/iqz_keycloak"
setx KC_DB_USERNAME postgres
setx KC_DB_PASSWORD postgres
setx KC_BOOTSTRAP_ADMIN_USERNAME admin
setx KC_BOOTSTRAP_ADMIN_PASSWORD admin
setx KC_HOSTNAME "http://localhost:8080"
setx KC_HTTP_ENABLED true
setx KC_WEB_ORIGINS "http://localhost:5173"
```

`setx` writes to the environment of the machine and takes effect in new
windows, so open a fresh one after running it.

### 6.3 Import the realm

Keycloak imports every realm file in `data\import` when it is started with
`--import-realm`.

```powershell
New-Item -ItemType Directory -Force C:\tools\keycloak\data\import
Copy-Item infra\docker\keycloak\realm-export.json C:\tools\keycloak\data\import\
cd C:\tools\keycloak
bin\kc.bat start-dev --import-realm
```

It prints the console URL when it is up:

```
Listening on: http://0.0.0.0:8080
```

The process stays in the foreground, so leave that window open.

### 6.4 Finish the realm

The export carries the client, the groups and the four users, but the client
roles it assigns to them are not defined in the export itself, so the roles
have to be created. The setup script does that, and it is idempotent:

```powershell
cd C:\src\iqz-kb
$env:KEYCLOAK_ADMIN_USERNAME = "admin"
$env:KEYCLOAK_ADMIN_PASSWORD = "admin"
$env:KEYCLOAK_REALM = "dev-realm"
node infra/setup\keycloak-setup.mjs
```

The script signs in to the **master** realm with the administrator from step
5.2, so it is that account and not one of the application users. It reads the
credentials from the environment, or from a `.env` in the repository root.

### 6.5 Check it

Open <http://localhost:8080/admin/master/console/#/dev-realm> and look at
**Users**. There should be four of them:

| Email | Password | Role | Client access |
|---|---|---|---|
| `admin@iqz.test` | `adminpass123` | admin | acme, globex |
| `editor@iqz.test` | `editorpass123` | editor | acme |
| `dev@iqz.test` | `dev123` | developer | acme |
| `viewer@iqz.test` | `viewerpass123` | viewer | acme |

---

## 7. Attachments (optional)

Attachments need somewhere to put the files, and the local answer is MinIO.
Without it the API still starts and everything except attachments works, so
this step can be left until somebody actually needs to attach a file.

MinIO runs on Windows as a single binary:

```powershell
# Download minio.exe and mc.exe, then:
C:\tools\minio\minio.exe server C:\data\minio --console-address ":9001"
```

In a second window, create the bucket:

```powershell
C:\tools\minio\mc.exe alias set local http://localhost:9000 minioadmin minioadmin
C:\tools\minio\mc.exe mb --ignore-existing local/iqz-kb-attachments
```

The console is at <http://localhost:9001> (`minioadmin` / `minioadmin`).

---

## 8. Run it

Two windows, one for each app.

```powershell
cd C:\src\iqz-kb\backend
npm run dev
```

```powershell
cd C:\src\iqz_kb\frontend
npm run dev
```

The API is on <http://localhost:3000>, the app on <http://localhost:5173>.
Open the app and sign in as `dev@iqz.test` / `dev123`.

---

## 9. Check it

```powershell
# The process is running:
curl.exe http://localhost:3000/api/health

# The database is reachable (this one answers 503 when it is not):
curl.exe http://localhost:3000/api/health/ready
```

Or with Node, which is on the machine either way:

```powershell
node -e "fetch('http://localhost:3000/api/health/ready').then(async r=>console.log(r.status, await r.text()))"
```

Then the scripts, which prove more than a health check does. The first three
need nothing but the database; the last one signs in for real, so it needs
the master realm's administrator:

```powershell
cd backend

npm test                    # the unit tests
npm run verify:search       # search and RLS against the seeded data
npm run verify:audit        # the audit log convention, against the schema

$env:KEYCLOAK_ADMIN_USERNAME = "admin"
$env:KEYCLOAK_ADMIN_PASSWORD = "admin"
npm run verify:auth         # sign in for real, then exercise the API
```

In `frontend/`, `npm test` runs the component and hook tests.

---

## When something goes wrong

| What you see | What it is | What to do |
|---|---|---|
| `npm.ps1 cannot be loaded because running scripts is disabled` | PowerShell will not run the `npm.ps1` shim | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, or run the commands in `cmd.exe` |
| `psql is not recognized` | The PostgreSQL command line client is not on the path | Nothing needs it: the npm scripts do the same work. `npm run db:info` says what the server has |
| `The connection role is not a superuser` | `db:create` connected with the wrong account | Set `DB_ADMIN_URL` to a superuser, and check its password |
| `Could not reach the database` on startup | The migrations have not been run, or `DATABASE_URL` points at a database that is not there | `npm run db:migrate`, and read the URL again |
| The API refuses to start with a message about the session time zone | The connection string is not a `postgres://` URL | Use a URL. A `host=... dbname=...` string cannot carry the UTC session option, and the application refuses it rather than storing the wrong instants |
| Every API call answers 401 | The audience does not match | Decode the access token, read `aud`, and set `KEYCLOAK_EXPECTED_AUDIENCE` to it |
| The realm is empty after Keycloak restarts | Keycloak was started without a database | Step 6.2 |
| The sign-in page never appears | The SPA is pointed at the wrong realm or the wrong Keycloak | The realm name has to be the same in `backend\.env` and `frontend\.env` |
| `EADDRINUSE` on 3000 or 5173 | Something else has the port | `netstat -ano | findstr :5173`, then `taskkill /PID <pid> /F` |
| `npm install` fails with `EPERM`, or a file is "busy or locked" | Something holds a file open: a dev server that is still running, or the antivirus | Stop the dev servers, and run `npm install` again |
| Attachments fail, everything else works | MinIO is not running | Step 7 |

---

## Where to go next

- [docs/ARCHITECTURE.md](ARCHITECTURE.md) for how the thing is put together.
- [docs/API.md](API.md) for the HTTP surface.
- [docs/SCHEMA.md](SCHEMA.md) for the database reference.
- [infra/setup/README.md](../infra/setup/README.md) for the same setup in
  more detail, and for the Docker route.

# IQZ KB

Internal developer knowledge base for IQZ.

Developers working across client projects hit recurring technical issues daily.
Before debugging, they search IQZ KB to check whether the problem is already
known and solved. Whatever the actual fix turns out to be, it gets written back
into IQZ KB so the next developer finds it.

**This is a fix-retrieval system, not a wiki.** A wiki is browsed; a
fix-retrieval system is searched under pressure while a build is red. That
distinction drives every design decision: see
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full plan, and
[docs/SCHEMA.md](docs/SCHEMA.md) for the database reference.

Both apps are built to the same three principles: single responsibility, no
repetition, and dependency inversion, with the layer boundaries written down
in [§15 of the architecture document](docs/ARCHITECTURE.md#15-engineering-principles).

---

## Stack

| Layer | Choice |
|---|---|
| Frontend | React 18 + TypeScript + Vite, TanStack Query, **Tailwind CSS v4** |
| Backend | NestJS (Node 22), REST + OpenAPI |
| Database | PostgreSQL 16: data *and* search indexes |
| Data access | Prisma (typed client, raw SQL where there is no equivalent) + Prisma Migrate |
| Auth | Keycloak (OIDC). The SPA holds a bearer token; the API is a resource server |
| Styling | Tailwind v4 with a `@theme` token block + `oklch()` colours, shadcn-style components on Radix primitives |
| Storage | S3-compatible object storage (MinIO locally, GCS in production) |
| Search | PostgreSQL full-text (`tsvector`) + `pg_trgm` + error fingerprint |

---

## Running locally

### Prerequisites

- Node.js 20.11 or newer
- Docker with Compose v2

The Nest CLI does not have to be installed globally: the project carries it as
a dev dependency, and `npm run dev` uses the copy in `node_modules`.

### One-time setup

There are three ways to run it. Pick one.

**A: Self-contained.** Docker provides PostgreSQL, Keycloak and MinIO.

```bash
# 1. Environment. The two apps have their own files and their own manifests.
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env

# 2. Install dependencies, one app at a time
cd backend && npm install && cd ..
cd frontend && npm install && cd ..

# 3. Start the local stack (from backend/, which owns the compose file)
cd backend && npm run infra:up && cd ..

# 4. Wait for Keycloak to finish importing the realm (first boot takes ~60s),
#    then run the migrations and seed data
cd backend
npm run db:migrate
npm run db:seed
cd ..
```

**B: Existing PostgreSQL and Keycloak.** If they are already running on this
machine, use [infra/setup/README.md](infra/setup/README.md). It covers
creating the database, importing the realm into the Keycloak admin console,
and the `.env` values to use.

In short, for setup B:

```bash
cd backend && npm install && cd ..
cd frontend && npm install && cd ..

cd backend
npm run db:create
npm run db:migrate
npm run db:seed

# Configure the realm: creates the client, scopes, roles, groups, users.
# These are the master realm's administrator, which is what the script signs
# in with; they are read from `.env` when it is already set there.
KEYCLOAK_ADMIN_USERNAME=… KEYCLOAK_ADMIN_PASSWORD=… \
KEYCLOAK_REALM=dev-realm node ../infra/setup/keycloak-setup.mjs
cd ..
```

`db:create` connects as a superuser: it defaults to
`postgres://postgres:postgres@localhost:5432/postgres`. Override with
`DB_ADMIN_URL` if your superuser differs:

```bash
cd backend
DB_ADMIN_URL=postgres://myadmin:secret@db.internal:5432/postgres npm run db:create
```

> **The application runs on the `postgres` role.** It is a superuser, so
> the application can read and write every row of every table and can
> alter the schema. That is a deliberate choice for a local setup: the
> read rules are in the application
> ([`backend/src/db/visibility.ts`](backend/src/db/visibility.ts)), and the
> database no longer holds a second copy of them, so there is nothing for
> a limited account to be refused by. One connection string, one role, and
> the application is the only thing that decides who may read and write
> what.
>
> A deployment that wants the database to be able to refuse a query should
> point `DATABASE_URL` at a limited account instead. Nothing else changes:
> the rules are in the query, so they hold whichever role the application
> connects as.

**C: Windows, with PostgreSQL and Node.js already installed.** No Docker, and
the two services that are not PostgreSQL run as ordinary programs: Keycloak
as a JDK and a zip, MinIO as a single binary. Follow
[docs/WINDOWS_SETUP.md](docs/WINDOWS_SETUP.md) from the top; it is the whole
procedure in one place, in PowerShell, with the commands in the order they
are run and a table of what to do when something goes wrong.

The short version:

```powershell
# 0. Your own superuser, once per window. The default is
#    postgres://postgres:postgres@localhost:5432/postgres
$env:DB_ADMIN_URL = "postgres://<superuser>:<password>@<host>:5432/postgres"

# 1. The environment
copy backend\.env.example backend\.env
copy frontend\.env.example frontend\.env

# 2. The code
cd backend; npm install; cd ..
cd frontend; npm install; cd ..

# 3. The database and its two roles (idempotent, no psql needed).
#    It prints the three lines to put in backend\.env.
cd backend; npm run db:create; cd ..

# 4. The schema and the data
cd backend; npm run db:migrate; npm run db:seed; cd ..

# 5. The simulated corpus, if you want a thousand articles to look at
cd backend; npm run db:seed:perf; cd ..

# 6. Keycloak: a JDK and a zip, with the realm imported from
#    infra/docker/keycloak/realm-export.json

# 7. The two apps, in two windows
cd backend; npm run dev
cd frontend; npm run dev
```

Open <http://localhost:5173> and sign in as `dev@iqz.test` / `dev123`.

### The schema and the client

The schema is described in `backend/prisma/schema.prisma` and is changed
with Prisma Migrate. `npm run db:migrate` applies the migrations, and
`npm run db:generate` writes the client the application imports from the
schema. The install generates it too, so a fresh checkout needs nothing
extra.

The baseline migration, `backend/prisma/migrations/0_init/migration.sql`,
is what the 32 knex migrations that came before it produce, written out.
It carries the 74 Row Level Security policies, the 16 functions and the 3
triggers by hand, because Prisma describes tables and not the rules about
who may read them. The policies were removed by the migration after it,
`2_remove_row_level_security`: the rules live in the application now, and a
second copy in the database is a copy that can drift. The functions and the
triggers stay, because the application calls them.
`npm run check:schema` compares the live schema against a committed
snapshot, so a change to a migration that is not applied to the database is
caught.

### Run the app

Two terminals, one for each app:

```bash
cd backend && npm run dev     # NestJS on http://localhost:3000
cd frontend && npm run dev    # Vite on http://localhost:5173
```

Open **http://localhost:5173**. The sign-in lands on the **Dashboard**,
which is the front door of the app: how the knowledge base is doing, and
where the gaps are. Search has its own address at `/search`.

### Sign in

Keycloak is seeded with four users, each with a different role:

| Email | Password | Role | Client access |
|---|---|---|---|
| `dev@iqz.test` | `dev123` | developer | acme |
| `editor@iqz.test` | `editorpass123` | editor | acme |
| `admin@iqz.test` | `adminpass123` | admin | all |
| `viewer@iqz.test` | `viewerpass123` | viewer | acme |

### Try the search

Press `/` to jump to the search box, or open `/search`. Paste the seeded
stack trace into it and the exact-match path should find the article:

```
java.sql.SQLTransientConnectionException: HikariPool-1 - Connection is not available, request timed out after 30000ms.
	at com.zaxxer.hikari.pool.HikariPool.getConnection(HikariPool.java:196)
	at com.acme.checkout.OrderService.reserve(OrderService.java:142)
```

The same trace with different line numbers should still match: line numbers
are stripped when the fingerprint is computed.

### The dashboard

**Dashboard** in the rail is the page that answers "how is the
knowledge base doing". Its panels describe the knowledge base: what is
being written and published, whether the searches are landing, whether
the fixes hold up, which articles people read, and where the gaps are.

A curator sees all of it. A reader sees the part their clients cover,
and the heading says which of the two they are looking at.

A reader does not get the panels that measure other people's work. A
viewer may not publish, may not give a verdict and may not touch the
taxonomy, so the leaderboard of publishers, the tally of verdicts, the
count of articles nobody has verified, the throughput of the writing
and the queue of articles needing attention are not on their
dashboard. What they get is the corpus they can see, what people are
reading in it, and their own searching. A contributor, who does that
work, gets all of it.

| Panel | What it says | Who gets it |
|---|---|---|
| Articles written | The articles written and published, by day or by month | Everyone but a viewer |
| Searches | The searches made and the searches that found nothing | Everyone |
| Readers | The articles read | Everyone |
| How the fixes are holding | The verdicts people gave: worked, didn't work, different cause | Everyone but a viewer |
| Top contributors | Who published the most articles, and how many | Everyone but a viewer |
| Most read | The articles in circulation, most read first | Everyone |
| Tag coverage | The thinnest tags first: the gaps | Everyone but a viewer |
| Articles needing attention | The ones marked out of date, the ones nobody has touched, the ones nobody has verified | Everyone but a viewer |

The work queue is not on it. **Unmet demand** has a page of its own,
because a list a person works through is a different thing from a page
of measurements.

**Top contributors** counts the published articles by the person the
article says published them, which is not always the person who wrote
it: an editor who publishes somebody else's draft is the one the
article names. An article that was published and then marked as out of
date still counts, because the person who published it put it into
circulation, and a draft does not count because nobody has seen it yet.

It follows the window too. The count is of the articles published in
the window, and the marks under each name are the buckets of that
window, so the panel says who published the most and when they did it.
The window and the bucket are the same ones the charts are cut by.

The window is a choice on the page: thirty days, ninety days, or twelve
months, and the series can be cut by day or by month. Two things are
worth knowing about the numbers.

**The figures carry the read rules.** An administrator sees every row
and everybody else sees their own, so "14 searches" means fourteen
searches by everybody for one and by one person for the other. The
response says which of the two it is. The tag coverage carries them
too: the count is of the articles the reader may see, so it describes
the same corpus as the rest of the page.

**The search line stops where the data stops.** The search rows are
swept after ninety days, so a twelve month series has no searches in its
earlier part. The line is broken there rather than drawn as a row of
zeroes, because "nobody searched" and "nothing was recorded" are
different facts.

Every chart has two buttons in its corner, a chart and a table, and the
table holds the same numbers the picture draws. Three of the four series
colours sit below three-to-one against white, so the meaning does not
rest on the colour alone.

### Keyboard shortcuts

The app is meant to be driven from the keyboard rather than the mouse.
Press `?` for the sheet at any time. The sheet says which of the keys
work on the page you are on: the ones that do not are dimmed and say
where they do work.

| Key | What it does |
|---|---|
| `/` | Jump to the search box |
| `j` / `k` | Move through the results |
| `Enter` | Open the selected result |
| `g` then `d` | Go to the dashboard |
| `g` then `s` | Go to the search |
| `g` then `b` | Go to the browse tree |
| `g` then `u` | Go to the unmet demand |
| `g` then `r` | Go to your drafts |
| `g` then `w` | Write an article |
| `g` then `a` | Go to the admin console |
| `r` | Turn reading mode on or off, on an article |
| `c` | Copy the link to the article, on an article |
| `e` | Edit the article, on an article you may revise |
| `Ctrl+s` | Save the draft, in the editor |
| `Ctrl+Enter` | Publish, in the editor |
| `t` | Change the theme |
| `?` | Show the shortcut sheet |
| `Esc` | Leave a field, close the sheet, close the drawer, or clear the selection |

The shortcuts stand down while you are typing in a field, so a `j` in an
error message stays an `j`. Press `Esc` to hand the keyboard back to the
page. A key with a modifier is the app's only where the app has said it
will be: `Ctrl+s` saves the draft in the editor and is the browser's
everywhere else.

The two-key navigation waits a moment for the second key and gives up
if it does not come. A key that completes nothing is not swallowed, so
a `g` pressed by mistake does not cost you the `j` you meant.

Submitting a search puts the cursor on the first result, so `j`, `k` and
`Enter` work straight away.

### Performance testing

`npm run db:seed` writes four hand-crafted articles: enough to prove the
search paths work, not enough to say anything about how a page behaves with
a thousand. For that there is a second seed:

```bash
npm run db:seed:perf
```

It generates a realistic corpus rather than filler:

| | Default |
|---|---|
| Articles | 1,200, drawn from 30 problem archetypes |
| Clients / projects | 12 / 25 (reusing any that already exist) |
| Developers | 25, spread across roles |
| Tags | 103, including auto-extracted error codes |
| Code blocks | ~3,600, in 3–5 languages |
| Verifications | ~3,700, with a realistic success-rate spread |
| Comments | ~1,050, including threaded replies |
| Search history | 2,500, a third of which returned nothing |
| Impressions | ~26,000, for the popularity term in the ranking |

Every generated article has a real stack trace, a real root cause and a
multi-block fix, so the search paths are exercised rather than bypassed:
pasting a stack trace still matches by fingerprint, with line numbers stripped.

The scale is adjustable:

```bash
npm run db:seed:perf -- --articles=5000 --comments=3000 --searches=10000
```

Re-running it replaces the previous corpus rather than adding to it: the
generated rows are marked (slugs begin with `perf-`, the users have a
`perf-` subject, the generated tags record the generator as their creator),
and a reset removes exactly those. The hand-written seed is untouched.
`--reset=false` replaces only the rows the run writes and leaves the rest of
the corpus alone.

Then open http://localhost:5173 and sign in as `dev@iqz.test` / `dev123`.
Browse lists every client, Search has facets to click, and Unmet demand has
a work queue in it.

Two things to know when reading the numbers:

- `GET /api/articles` returns 50 rows by default and caps at 200, so the
  Browse page renders at most 200 cards however large the corpus is. Pass
  `?limit=200` to hit the cap.
- Search latency is dominated by the trigram similarity scan over
  `error_signature`. At ~1,200 articles a query takes ~350 ms, against the
  p95 < 200 ms target in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The
  `similarity() > 0.3` predicate is not index-accelerated: the GIN trigram
  index only serves the `%` operator.

### The admin console

Signing in as an administrator adds an **Admin** section to the navigation.
It has four tabs:

| Tab | What it is for | Who |
|---|---|---|
| Clients & projects | Create, rename, retire and delete clients; create, edit and delete projects | clients: admin · projects: admin, editor |
| Taxonomy | Create, rename, reclassify, promote, merge and delete tags | admin, editor |
| Users & access | Rename, change a role, deactivate an account, grant and revoke project access for a client | admin |
| Audit log | Every publish, edit, reveal and administrative change (read only) | admin |

Two of those cells are empty on purpose, and the reason is in the schema
rather than in a policy:

**Users are not created or deleted here.** A person reaches the system by
signing in through the identity provider, which provisions their row on
first sight of them. And `articles.author_id`, `attachments.uploader_id`
and `article_revisions.edited_by` reference `users(id)` without
`ON DELETE CASCADE`: an article must not disappear because its author did,
so deleting a user who has written anything fails the foreign key.
Deactivation is the delete: it ends their access, it is reversible, and it
leaves the articles and the audit trail intact.

**The audit log is read-only.** Nothing in the codebase updates or deletes
a row of it, and the database refuses to: the application role holds
`INSERT` and `SELECT` only, and a trigger rejects an `UPDATE` or a `DELETE`
even if a grant is restored. That property is the whole point: an audit log
that can be edited is not evidence of anything, so the console offers no
button that would do it, and neither does the database.

Deleting a tag takes it off the articles that carried it, but the articles
stay. A curated tag that articles are filed under is refused: merging it
into its replacement keeps the articles and moves them, where deleting
would quietly un-file them.

Two things about the design are worth knowing before using it.

**Roles come from Keycloak, not from this database.** The role in a token
is what the application uses, and the auth service re-asserts it on every
request, so a role written straight into the database would be undone
within a minute. The console therefore *pins* a role rather than setting
one: the pin is stored in `users.role_override`, is shown as **Role
pinned**, and can be cleared with **Unpin**, which hands the role straight
back to Keycloak. The last active administrator cannot be demoted or
deactivated, and nobody can change their own role.

**A grant from Keycloak cannot be revoked here.** Access that comes from a
`client-<slug>` group is reconciled on every sign-in, so revoking it in the
database would simply put it back. Those grants are marked **Keycloak** and
the group membership is what has to change.

**A client with articles is retired, not deleted.** `articles.client_id`
cascades on delete, so removing a client that still has articles would take
every one of them with it, silently. The API refuses, and the console offers
a **retire** action instead: the client drops out of the filters, keeps
everything, and can be restored. A client with nothing attached gets a real
delete, behind a confirmation that names what goes with it. The same rule
applies to projects.

```bash
npm run verify:admin   # signs in for real, then exercises every admin endpoint
```

Every script here refuses to run when `NODE_ENV` is `production`, and
every script prints a summary rather than the contents it was given: a
count of articles rather than their bodies, a count of users rather than
their addresses. `npm run users` prints a summary of the realm, and
`npm run users -- --detail` prints one line per user, which is refused
against a production realm.

### Tests

```bash
# In backend/:
npm test                # unit tests: fingerprinting, query classification, code blocks, secret scanning
npm run verify:search   # search and the read rules, against the seeded data
npm run verify:roles    # the read rules for all four roles, through the API
npm run verify:auth     # end-to-end: sign in for real, then exercise the API with a bearer token
npm run verify:views    # a view is a reader arriving: fetches and button presses do not count
npm run verify:related  # the list under an article: the order, the reasons, the limits

# In frontend/:
npm test                # component and hook tests
```

`verify:search` connects as the application role, sets `app.user_id` exactly
the way the API does, and proves three things: that a keyword search finds the
right article, that a pasted stack trace matches by fingerprint, and that a
developer sees only the articles of the clients they are granted.

`verify:auth` signs in `dev@iqz.test` and `admin@iqz.test` through Keycloak
and checks the whole path (token, claims, `/me`, search, article read) plus
that the developer sees strictly fewer clients than the admin. It needs the
Keycloak administrator credentials:

```bash
KEYCLOAK_ADMIN_USERNAME=… KEYCLOAK_ADMIN_PASSWORD=… npm run verify:auth
```

Both variables are read from `.env` as well, so on a machine where they are
already set the command above needs no arguments.

These are the credentials of the **master realm's** administrator, not of a
user in the application realm. They sign in with `admin-cli` against
`master`, which is a separate login from `admin@iqz.test` and friends: the
application realm's users carry the application roles, while the master
administrator is the one that can reach the admin API to configure clients,
scopes and roles. A Keycloak started from the compose file bootstraps that
account as `admin` / `admin`; an existing instance keeps whatever it was
created with.

It enables direct access grants on the public client for the duration of the
run and switches them back off afterwards, because the authorization-code +
PKCE flow needs a real browser.

### Useful URLs

| URL | What |
|---|---|
| http://localhost:5173 | The app |
| http://localhost:3000/api/docs | Swagger API docs |
| http://localhost:3000/api/health | Liveness: the process is running |
| http://localhost:3000/api/health/ready | Readiness: the database can be reached (`503` when it cannot) |
| http://localhost:8080 | Keycloak admin console: sign in as the master-realm administrator (`KEYCLOAK_ADMIN_USERNAME`) |
| http://localhost:8080/admin/master/console/#/master/realms | Realm list: import the `dev-realm` realm here |
| http://localhost:9001 | MinIO console (minioadmin / minioadmin) |

`/api/metrics` is also there, and it is behind the admin role: the
counters in the Prometheus text format.

The Swagger page is generated from the running application, so it cannot
describe an API that is not the one there. The same document is written
to [docs/openapi.json](docs/openapi.json), and
[docs/API.md](docs/API.md) is the written account of the surface: the
authentication, the conventions, and every route.

```
npm run openapi            # write docs/openapi.json (from backend/)
npm run validate:openapi   # check it for gaps and dangling references
npm run verify:openapi     # open the Swagger page in a browser and check it
```

### Logging

The API writes structured JSON to stdout. One record per request, with
the request id, the actor, the address, the route and the status, and one
record per security event: a sign-in, a sign-out, a refusal, a
rate-limited request, a read of the audit log.

```bash
LOG_PRETTY=false npm run dev   # JSON, for a collector (from backend/)
LOG_LEVEL=warn npm run dev      # quieter
```

The two things worth knowing: the level defaults to `info` in production
and `debug` elsewhere, and the log never carries a credential, an email
address, a query string or a SQL statement. See
[docs/LOGGING.md](docs/LOGGING.md).

### Resetting

```bash
npm run infra:reset   # destroys the database and MinIO volume (from backend/)
```

---

## How it works

### The search path

Search is the product. A query is classified before retrieval:

- **Stack trace**: more than three lines with frame markers. The exception
  class and top three frames are extracted and hashed into a *fingerprint*,
  with line numbers stripped so the same error matches across builds.
- **Error code**: `ORA-12154`, `SQLSTATE[…]`, an HTTP status, or a bare
  exception name.
- **Text**: everything else.

Four retrieval paths are then merged:

| Path | Mechanism | Precision |
|---|---|---|
| Exact fingerprint | hash equality | Highest: the same bug, verbatim |
| Full-text, prose | `websearch_to_tsquery('english', …)` against a weighted `tsvector` | High |
| Full-text, code | the same query against a `simple`-dictionary vector, so identifiers match exactly | High |
| Fuzzy | `pg_trgm` similarity against the stored error signature | Medium |

Results are ranked so that text relevance dominates, an exact fingerprint
match is a strong signal, and, importantly, **the fix success rate counts**.
An article that twelve of fifteen developers confirmed outranks a newer,
plausible-looking one with no track record.

The ranking weights live in
[`backend/src/shared/search.ts`](backend/src/shared/search.ts) rather than in
SQL, so they can be tuned against real queries without a migration.

The whole search is one SQL statement. The results, the three facet counts
and the total all come from the same `matched` set, which is materialised
and read five times rather than rebuilt five times, so the match is
evaluated once per request and the request is one round trip rather than
five. The popularity term reads two counters on the article row
(`impression_count`, `click_count`) rather than counting the impression
table, because that table has one row per article per search: counting it
made a search cost more the more searches anybody had run.

### Related articles

Every article carries a list of the other articles about the same failure, at
the bottom of the page. It is the compounding the knowledge base is for: the
same error turns up in one project and then in another, and the second reader
should find the first answer without searching for it again.

The list is found by the same signals the search uses, so an article that a
search would have found is an article that is listed here:

| Signal | What it means |
|---|---|
| Exact fingerprint | The same error, verbatim: the exception class and the top three frames are the same |
| Error fragment | The same error seen from somewhere else: the line that says what went wrong is the same, but the frames name a different class |
| Title | The same problem in different words |

The error fragment is a generated column on the article row, so there is one
rule for it rather than two, and it is the same rule the API applies when it
reads an error out of a pasted stack trace. It is the unit the fingerprint
cannot cover: two projects that hit the same null claim in different services
have the same error and different fingerprints.

The list is not filtered by client. Visibility is decided by the read policy,
so a reader is shown what they may see and not only what their own project
wrote. The reason an article is listed is shown with it, because "related" on
its own tells the reader nothing about whether it is their error.

### Printing

Somebody is going to print a fix: pin it to a wall, or hand it to a client.
What comes out of the printer is the article and nothing else, on white paper,
in a size a person can read from a wall.

The rules are in one media query in
[`frontend/src/index.css`](frontend/src/index.css). The console comes off the
page (the navigation rail, the metadata rail, the buttons), the palette is
replaced with black on white so a dark-mode printout is not pale text on a
white page, the error signature is unfolded, and the article's address is
printed under the title, because a printout is a copy and has no way back to
the article it came from.

The parts that do not print say so themselves, with `data-print="hide"`, so
a section added later prints unless somebody decides it should not.

### Zero index lag

The search vectors are PostgreSQL `GENERATED` columns. They recompute inside
the same transaction as the write, so a freshly published article is
searchable immediately. There is no separate index to rebuild and no rebuild
lag, a real advantage of Postgres over a separate search engine under a
direct-publish workflow.

### Access

**Visibility follows the grants.** A developer reads the published or
outdated articles of the clients they have been granted, and the articles
that belong to no client at all. Curators (`editor`, `admin`) read
everything. What stays private is a draft: its author and the curators see
it, nobody else does.

Two layers enforce that, both required:

1. **The read rules.** They are written out in the application, in
   [`backend/src/db/visibility.ts`](backend/src/db/visibility.ts), and every
   query that reads a client, a project or an article carries them. A
   missing `WHERE` clause cannot leak a draft the caller was never meant to
   see, because the clause is not what decides.
2. **Service layer.** The services decide who may do what: an author may
   revise their own article, a curator may revise anyone's, and deleting is
   narrower still.

There is no third layer. The database used to hold the same read rules as
Row Level Security policies, and those policies are gone (migration
`2_remove_row_level_security`): they were a second copy of rules that are
already enforced, and a second copy is a copy that can drift. The
application is now the only thing that decides who may read and write
what, and the answer is the same whichever role the application connects
as.

`npm run verify:roles` checks this end to end: it signs in as an
administrator, an editor, a developer and a viewer, and checks that a
curator sees every client, that the other two see only the clients they
have been granted, that a developer cannot open or find an article of
another client, and that a viewer cannot write anything at all. The script
does not say which connection is in use, because the answer has to be the
same either way.

The application connects with one URL, `DATABASE_URL`, and it runs on the
PostgreSQL superuser. Migrations use `DATABASE_MIGRATION_URL`, which points
at the same superuser.

A superuser connection gives the application the whole database: every row,
every table, and the schema itself. The read rules are in the application,
so the database has nothing to refuse and nothing to say. A deployment that
wants the database to be able to refuse a query points `DATABASE_URL` at a
limited account instead; the rules are in the query, so they hold either
way.

The roles `iqz_app` and `iqz_identity` are gone. Migration
`3_drop_the_unused_roles` takes their privileges away and drops them: they
were left over from when the application ran on one and the sign-in path on
the other, and a left-over role that can log in and holds a grant on every
table is a way in that nobody is watching.

### Audit columns

**Every table carries the same six columns**: `created_at`, `created_by`,
`updated_at`, `updated_by`, `deleted_at`, `deleted_by`, so that every row
can say who made it, who last changed it, and who removed it. The append-only
`audit_log` and the migration tool's own bookkeeping table are the exceptions.

A deleted row is **kept, stamped, and hidden**: it disappears from search and
from every list, and the removal is on the record rather than only the
absence of the row. `npm run verify:audit` checks the convention against the
schema.

### Authentication

The SPA signs in with the authorization-code + PKCE flow and holds an access
token. The API is an OAuth2 resource server for the application routes: it
never issues tokens for them and never sees a client secret. The session
itself is kept on the API side, in an HttpOnly cookie.

```
Browser ──PKCE──> Keycloak ──code──> SPA ──code + verifier──> API
API ──exchange──> Keycloak ──refresh token──> HttpOnly cookie
API ──access token──> SPA ──Authorization: Bearer──> API ──JWKS──> Keycloak
```

Three checks matter beyond the default signature-and-expiry validation, and
all three are on the API side:

- **RS256 is pinned**: closes the alg-confusion bypass.
- **The issuer is checked**: a token from another realm on the same Keycloak
  instance is rejected.
- **The audience is checked**: without it, a service-account token minted
  for any other client in the realm would pass, because the signature is
  equally valid.

On the client side, refreshes are coalesced behind a single promise so a
burst of 401s turns into exactly one request.

**The refresh token is never in the browser's reach.** It is in a cookie
that is `HttpOnly`, so no script in the origin can read it, and it is scoped
to `/api/auth`, so it is not sent with the application routes at all. The
SPA holds the access token in memory and never writes a token to
`localStorage` or `sessionStorage`. A reload and a second tab need nothing
else: the cookie is the session. The realm rotates refresh tokens, so a
refresh token that was copied stops working at the first refresh, and signing
out revokes it and ends the SSO session at Keycloak.

`npm run verify:session` checks the whole path against the running
services.

### Data classification

Every article carries a classification (`general_knowledge`, `client_internal`,
`client_confidential`, `secret`), a **handling** label, not an audience.

**Visibility follows the grants.** A developer reads the published articles
of the clients they have been granted, and the articles that belong to no
client at all. Curators (`editor`, `admin`) read everything. Drafts stay
private to their author and to curators.

Articles also record `client_id` and `project_id`: where the issue came from.
They drive the Browse grouping, and they decide who may read the article.

What the classification still does:

- `client_confidential` and `secret` articles have their **excerpt redacted**
  wherever they are listed: a search result, a browse row, a duplicate
  candidate. The title stays, so the article is still findable; the symptom
  text is the part that would end up in a screenshot of a result page.
- a `secret` article's body comes back blank until it is revealed
- every reveal of masked content is written to the audit log
- a `secret` article is **discovered** only by a curator (an admin or an
  editor) and by its own author. It does not turn up in search results, in
  the Browse tree, or in a list of articles for anybody else. It stays
  reachable by its id or its slug, so a curator hands one over as a link.

So the classification protects against **accidental** exposure (a snippet in
a search result, a dashboard screenshot, an export) rather than restricting
who can read.

### Tag taxonomy

Curated technology tags (admin-seeded) + free-form tags + auto-extracted
error codes. Auto-extraction is the highest-trust signal in the system:
nobody mistypes `NullPointerException`.

To stop the taxonomy rotting, creating a free-form tag that closely resembles a
canonical one surfaces the canonical tag instead. Curators can merge tags
through the admin API, which rewrites every article reference.

---

## Repository layout

```
iqz-kb/
├─ backend/                    NestJS
│  ├─ package.json             its own manifest and its own lockfile
│  ├─ .env                     its own environment
│  ├─ prisma/
│  │  ├─ schema.prisma         the data model
│  │  └─ migrations/           the migration history
│  ├─ src/
│  │  ├─ common/               guards, decorators, fingerprinting, types
│  │  ├─ config/               validated environment configuration
│  │  ├─ db/                   Prisma setup, the read rules, audit log
│  │  ├─ shared/               types, permissions, search constants, labels
│  │  └─ modules/              auth, clients, articles, search, tags,
│  │                           code-blocks, attachments, feedback, analytics
│  └─ scripts/seed.js
├─ frontend/                   React + Vite + Tailwind v4
│  ├─ package.json             its own manifest and its own lockfile
│  ├─ .env                     its own environment
│  └─ src/
│     ├─ components/           layout, cards, badges, filters, markdown
│     │  ├─ article/           the article page's parts
│     │  ├─ charts/            the dashboard's charts: scale, frame, line, bar,
│     │  │                    contributors
│     │  └─ ui/                button, badge, form, spinner, section
│     ├─ hooks/                form state
│     ├─ lib/                  api modules, query hooks and keys, auth,
│     │                        http client, keycloak grants, lookups
│     ├─ shared/               the copy of the shared vocabulary this app uses
│     └─ pages/                login, dashboard, search, article, editor, drafts,
│                              browse, unmet, admin
├─ infra/
│  ├─ docker/                  compose stack, Postgres roles, Keycloak realm
│  └─ setup/                   bootstrap for existing PostgreSQL / Keycloak
└─ docs/
   ├─ ARCHITECTURE.md          the full architecture plan
   ├─ API.md                   the HTTP surface, written out
   ├─ SCHEMA.md                database schema reference
   ├─ WINDOWS_SETUP.md         setting it up on a new Windows machine
   ├─ LOGGING.md               the log contract: what each record means
   ├─ AUDIT.md                 the architecture and design audit, and its open findings
   ├─ SECURITY_AUDIT.md        the repository security review
   ├─ FINDINGS_2026-12-29.md   the verification of the two audits above, and what it fixed
   ├─ openapi.json             the generated OpenAPI document
   ├─ erd.md                   the ERD: picture, Mermaid source and plain text
   └─ erd.mjs                  the ERD generator
```

The two apps are separate: separate manifests, separate lockfiles,
separate `.env` files, separate installs, separate builds. There is no
workspace at the root and no package that both depend on.

The layers are strict and may only be depended on downwards:
`pages → components → hooks → api → http` in the SPA, and
`controller → service → repository → database` in the API. The rules are
in [§15 of the architecture document](docs/ARCHITECTURE.md#15-engineering-principles).

---

## Deployment

Deployment is deliberately not yet settled: the production network path
depends on what connectivity the organisation already has. The application is
containerised and the storage layer sits behind an interface, so the local
MinIO setup and Google Cloud Storage are interchangeable.

The API has a Dockerfile (`backend/Dockerfile`) and a compose service
behind the `prod` profile:

```bash
cd backend
docker compose --env-file .env -f ../infra/docker/docker-compose.yml --profile prod up -d --build
npm run db:migrate    # run these before the first container comes up
```

The container writes its log to stdout and the runtime collects it,
rotating at 10 MB with five files kept. The collector that ships those
records to a log store is the deployment step that turns them into alerts.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the intended GCP topology
and the reasoning behind it, and [docs/LOGGING.md](docs/LOGGING.md) for what
each record means.

---

## Not built yet

Scoped out of v1 by decision, and listed here so they are not mistaken for
oversights:

- **AI features**: semantic search, drafting, summarisation. None.
- **Git provider integration**: articles are self-contained snapshots.
  Snippet drift is handled through `version_scope` and a recency hint rather
  than by live sync.
- **Client-facing portal**: IQZ employees only.
- **Review queue**: publishing is direct. Quality is controlled after
  publication through verification, ranking, and duplicate detection.

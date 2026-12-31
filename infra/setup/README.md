# Running IQZ KB against existing services

Use this when PostgreSQL and Keycloak are already running on the machine and
you do not want IQZ KB's own containers to fight them for the ports.

> **On Windows:** [docs/WINDOWS_SETUP.md](../../docs/WINDOWS_SETUP.md) is
> this procedure in one place, in PowerShell, for a machine that already has
> PostgreSQL and Node.js. It also covers running Keycloak and MinIO as
> ordinary programs rather than containers.

Assumes:

- PostgreSQL reachable at `localhost:5432`, superuser `postgres` / `postgres`
- Keycloak reachable at `http://localhost:8080`

---

## 1. PostgreSQL

```bash
cd backend && npm run db:create
```

That creates the `iqz_kb` database plus the `iqz_app` and `iqz_identity`
roles. It connects as a superuser: the default is
`postgres://postgres:postgres@localhost:5432/postgres`. Override it if your
superuser differs:

```bash
DB_ADMIN_URL=postgres://myadmin:secret@db.internal:5432/postgres npm run db:create   # from backend/
```

It is idempotent, so running it twice is safe. It needs the backend's
dependencies installed, so run `npm install` in `backend/` first.

`npm run db:info` says what the server has: its version, the databases, and
whether the two roles the application expects are there. It reads and writes
nothing.

If you would rather apply the SQL by hand, the equivalent is in
`infra/setup/postgres-bootstrap.sql`:

```bash
psql -U postgres -h localhost -f infra/setup/postgres-bootstrap.sql
```

The script is there for the machines that have the command line client. The
npm script does the same work without it, and `pg` is already a dependency
of the application.

**Do not point the application at `postgres://postgres:postgres@…` as its
runtime role.** The `postgres` role is a superuser, and a superuser bypasses
Row Level Security. The policies that keep one client's articles out of
another client's search results would never fire.

---

## 2. Keycloak

Two options. **Read the warning on option A before choosing.**

### Option A: Add the client to the existing realm (recommended)

No realm overwrite, so nothing that already exists is touched.

1. Open the realm → **Realm settings → Clients → Create client**
   - Client type: **Public client** → Next
   - Client ID: `iqz-kb-web`
   - Client name: `IQZ KB Web` → Next → **Save**
2. On the `iqz-kb-web` client → **Settings**
   - Standard flow: **ON** · Implicit flow: OFF · Direct access grants: OFF · Service accounts: OFF
   - Valid redirect URIs: `http://localhost:5173/login`
   - Web origins: `http://localhost:5173`
   - **Advanced → PKCE Code Challenge Method: `S256`**
3. **Client scopes → Create mapping → Add dedicated scope → Create new client scope**
   - Name: `iqz-kb-groups` · Protocol: `openid-connect` → Save
4. On the `iqz-kb-groups` scope → **Mappers → Create → Add new mapper**
   - Mapper type: **Group Membership**
   - Claim name: `groups` · Full path: **OFF**
   - Access token: **ON** · Userinfo: **ON** · ID token: OFF → Save
5. On the `iqz-kb-web` client → **Client scopes → Add dedicated scope** → select
   `iqz-kb-groups` → **Add**
6. On the `iqz-kb-web` client → **Dedicated scope → Mappers → Add new mapper**
   - Mapper type: **Audience**
   - Included client audience: `iqz-kb-web`
   - Access token: **ON** · ID token: OFF → Save
7. On the `iqz-kb-web` client → **Client roles → Create client role**: add
   `admin`, `editor`, `developer`, `viewer` (skip any that already exist).

   Roles are **client** roles, not realm roles. The realm is shared with other
   applications, and a role named `admin` would sit in it next to everyone
   else's. A client role is namespaced to `iqz-kb-web`.
8. **Groups → New group**: create `client-acme` and `client-globex`. Leave
   the **top-level group toggle ON** so the group path is `/client-acme`.
9. **Users → Add user**: add the four test users. Set a non-temporary
   password, then on each user:
   - **Details** → Email: `dev@iqz.test` (etc.), Email verified: ON
   - **Credentials** → Set password, temporary: **OFF**
   - **Roles → Attribute Mapping → Client Roles** → assign the matching role
     on the `iqz-kb-web` client
   - **Groups → Join** → add it to `client-acme`
10. **Realm settings → Security defenses**: turn on **Revoke refresh
    token** and set **Max refresh token reuse** to `0`. The realm then
    rotates the refresh token: every refresh issues a new one and revokes
    the old, so a refresh token that was copied stops working at the first
    refresh (IQZ-012). Set **SSO session idle timeout** to 30 minutes as
    well.

> Doing this by hand is error-prone. `infra/setup/keycloak-setup.mjs` does all
> of it, idempotently, and also removes the realm roles an earlier version of
> the setup created.

| Email | Password | Client role | Groups |
|---|---|---|---|
| `admin@iqz.test` | `adminpass123` | admin | client-acme, client-globex |
| `editor@iqz.test` | `editorpass123` | editor | client-acme |
| `dev@iqz.test` | `dev123` | developer | client-acme |
| `viewer@iqz.test` | `viewerpass123` | viewer | client-acme |

### Option B: The exported `dev-realm`

Nothing existing is overwritten, and the realm comes with the client, the
scopes, the groups and the test users in it.

1. Go to `http://localhost:8080/admin/master/console/#/master/realms`
2. Realm dropdown → **Import realm** → upload
   `infra/docker/keycloak/realm-export.json`

That creates the realm, the client, the scopes, the groups and the test users
in one step.

> The export carries the four users and the client roles they are meant to
> hold, but it defines no client roles at all: the `roles` block in the
> export holds the realm roles and nothing else. So the roles have to be
> created before the assignments mean anything, and `keycloak-setup.mjs`
> creates them and assigns them, idempotently. Run it after the import,
> which is what step 6.4 of
> [docs/WINDOWS_SETUP.md](../../docs/WINDOWS_SETUP.md) does.

> **On re-import over an existing realm:** Keycloak's export does not reliably
> round-trip password hashes, so re-importing can leave existing users
> unable to sign in until their passwords are reset. That is why option A is
> the recommended path for a realm that already has users in it.

> **If Keycloak runs `start-dev` with no database**, the realm lives in an
> in-memory H2 store and is **lost on restart**. Point Keycloak at PostgreSQL
> to fix it:
>
> ```yaml
> KC_DB: postgres
> KC_DB_URL: jdbc:postgresql://postgres:5432/iqz_keycloak
> KC_DB_USERNAME: postgres
> KC_DB_PASSWORD: postgres
> ```
>
> The database it needs is created by a script, so the PostgreSQL command
> line client is not needed for it either:
>
> ```bash
> npm run db:create-keycloak   # from backend/
> ```

### If you want to script the merge

`infra/setup/merge-realm.mjs` merges the IQZ KB configuration into an
exported realm JSON, idempotently:

```bash
node infra/setup/merge-realm.mjs exported-realm.json > merged.json
```

Then import `merged.json` with **overwrite existing** enabled. Use this on a
throwaway realm. See the re-import warning above.

---

## 3. Environment

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Then set:

```bash
DATABASE_URL=postgres://iqz_app:iqz_app_dev@localhost:5432/iqz_kb
DATABASE_MIGRATION_URL=postgres://postgres:postgres@localhost:5432/iqz_kb
IDENTITY_DATABASE_URL=postgres://iqz_identity:iqz_identity_dev@localhost:5432/iqz_kb

KEYCLOAK_BASE_URL=http://localhost:8080
KEYCLOAK_REALM=dev-realm        # the realm the export creates, or the one
                                # you added the client to (option A)
KEYCLOAK_CLIENT_ID=iqz-kb-web
KEYCLOAK_EXPECTED_AUDIENCE=iqz-kb-web
```

The realm name has to be the same in `backend/.env` and `frontend/.env`: the
SPA signs in against Keycloak itself and the API checks the tokens that come
back, so a mismatch between the two files is a sign-in that appears to work
and then fails on every request.

`KEYCLOAK_EXPECTED_AUDIENCE` must match the `aud` claim Keycloak puts in the
access token. If sign-in appears to work but every API call returns 401,
that is the thing to check: decode the access token and look at `aud`.

## 4. Object storage

IQZ KB needs somewhere to put attachments. If you do not have MinIO running:

```bash
cd backend && npm run infra:minio
```

That is the only container IQZ KB needs when PostgreSQL and Keycloak are
already provided. On a machine with no container runtime, MinIO runs as a
single binary; the Windows guide in
[docs/WINDOWS_SETUP.md](../../docs/WINDOWS_SETUP.md) has the commands.

Attachments are the only thing that needs it: without MinIO the API starts
and everything except attachments works.

## 5. Run

```bash
cd backend && npm install && cd ..
cd frontend && npm install && cd ..

cd backend
npm run db:migrate
npm run db:seed
cd ..

cd frontend && npm run dev
```

Open http://localhost:5173 and sign in as `dev@iqz.test` / `dev123`.

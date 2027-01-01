# Plan: move access checks into the application

**Status:** implemented, 2026-12-31. Amended 2027-01-01: the rule for the
failing-search list was added, the policies were dropped, and one number in
the record was corrected. The plan is kept as the record of what was decided
and why.

## Goal

The backend decides who can read and change what, without relying on PostgreSQL Row Level Security (RLS). Keycloak still supplies the role and client groups.

## Why

The backend connects to PostgreSQL as `postgres`, a superuser, and PostgreSQL skips RLS for superusers. The read rules for clients, projects and articles existed only in RLS policies, so on such a setup any signed-in user can read other people's drafts and other clients' articles. `npm run verify:auth` fails on this: a developer sees as many clients as an administrator.

## The rules

| Who | Can read |
|---|---|
| Admin, editor | Everything |
| Developer, viewer | Granted clients and their projects; their own articles in any status; published or outdated articles that have no client or project, belong to a granted client, or are opened by a share link |

`secret` articles stay hidden from lists and search, as they are now (see [`secret-visibility.ts`](../backend/src/modules/articles/secret-visibility.ts)).

The source of these rules was the `articles_select`, `clients_select` and `projects_select` policies in [`0_init/migration.sql`](../backend/prisma/migrations/0_init/migration.sql).

One more rule was added on 2027-01-01, and it is about a table the three above do not cover:

| Who | Can read |
|---|---|
| Admin | Every failing search in the unmet-demand dashboard |
| Editor, developer, viewer | Their own failing searches, and nobody else's |

A failing search is a row in `search_queries`, and a raw query is whatever the developer pasted, which is usually a stack trace. The rule was already stated by the `search_queries_select` policy, and it was the one read that was still left to the database: on a connection that bypasses the policies it handed every developer the raw query text of every other developer. It is now applied in the query, in [`analytics.repository.ts`](../backend/src/modules/analytics/analytics.repository.ts), the same way `/me/searches` already applies it. It is not in [`visibility.ts`](../backend/src/db/visibility.ts) because that module is about the client grants, and this rule is about who owns a row.

## Design

One module, [`visibility.ts`](../backend/src/db/visibility.ts), holds the rules. Every query that reads a client, a project or an article carries them.

| Function | Use |
|---|---|
| `clientScope(user)` | Prisma queries on clients |
| `projectScope(user)` | Prisma queries on projects |
| `articleScope(tx, user)` | Prisma queries on articles |
| `articleScopeSql(user, alias)` | Raw SQL queries on articles |
| `clientScopeSql(user, alias)` | Raw SQL queries that join the clients table |
| `projectScopeSql(user, alias)` | Raw SQL queries that join the projects table |

Combine `articleScope` with `AND`. It contains an `OR` of its own, which spreading it into another condition could overwrite.

```ts
where: { deleted_at: null, AND: [await articleScope(tx, user)] }
```

The user's `clientIds` and `role` are already on the request, set by [`auth.service.ts`](../backend/src/modules/auth/auth.service.ts).

The scope has to be combined with `AND` rather than spread into the `where`, because the secret-visibility rule is also a `where` and has an `OR` of its own. Spreading either would overwrite the other.

## Steps

Paths are under `backend/src/modules/`.

| # | Work | Where | Done when | Status |
|---:|---|---|---|---|
| 0 | Put the code under version control or back it up. Find out why tests already fail (8 tests, 63 test files, before any change). | `backend/` | New failures can be told from old ones | Done. The tree was clean and on `main`; the branch is `feature/app-access-control`. The suite was green before any change: 61 files, 595 tests, so there was nothing to tell apart. |
| 1 | Unit test the visibility rules | `db/visibility.ts` (under `backend/src/`) | Each role produces the expected filter | Done. `db/visibility.spec.ts`, 16 tests. |
| 2 | Articles: open by ID or slug, list, related, duplicate check | `articles/article.repository.ts` | A developer gets "not found" for another client's article and for others' drafts | Done. |
| 3 | Search and browse | `search/search-query.ts`, `browse/browse.repository.ts` | Results, facets and counts include only visible articles | Done. The facets join the clients and the projects, so those joins carry the rules as well. |
| 4 | Clients, projects (including article counts), bookmarks | `clients/client.repository.ts`, `clients/project.repository.ts`, `feedback/bookmark.repository.ts` | A developer sees only granted clients | Done. |
| 5 | Child records: comments, verifications, attachments, revisions, code blocks, share links, click tracking | `feedback/`, `attachments/`, `articles/` | None can be reached for a hidden article | Done. Every child table is filtered by the visibility of the article it hangs off. |
| 6 | Routes that change data: confirm role and ownership checks | All controllers and services | A viewer cannot write, and nobody can change what they should not | Done. The role guards were already on the write routes. Two holes were closed: an article could be filed under a client the author has not been granted, and a project could be named with a client that does not own it. |
| 7 | Test all four roles through the API, then run the `verify:*` scripts | `backend/scripts/` | `npm run verify:auth` passes while connected as `postgres` | Done. `scripts/verify-roles.js` is new (`npm run verify:roles`). Every `verify:*` script passes on both connections. |
| 8 | Update comments and docs that say RLS does the filtering | Repositories, `README.md`, `docs/` | They match the code | Done. |
| 9 | The failing-search list, which was still left to the policies | `analytics/analytics.repository.ts` | A developer sees their own failing searches and nobody else's, on a connection that bypasses the policies | Done, 2027-01-01. The filter is in the query. Two tests in the integration suite and one check in `scripts/verify-roles.js` hold it. |
| 10 | Drop the policies | `prisma/migrations/2_remove_row_level_security/` | No table has Row Level Security and no policy is left | Done, 2027-01-01. See "The policies, dropped" below. |
| 11 | One connection, on the superuser | `db/`, `config/` | The application has one URL and one role | Done, 2027-01-01. The two connections the roles separated are one, and the application runs on `postgres`. The rules are in the query, so they hold on any role. |
| 12 | Drop the roles the application no longer connects as | `prisma/migrations/3_drop_the_unused_roles/` | `iqz_app` and `iqz_identity` are gone, default privileges and all | Done, 2027-01-01. They could log in, and `iqz_app` carried a default privilege that would have handed it every table created from here on. |
| 13 | The audit log, append-only against the application again | `prisma/migrations/4_the_audit_log_is_append_only_again/` | An `UPDATE` or a `DELETE` on `audit_log` is refused, and the retention sweep still works | Done, 2027-01-01. The trigger exempted the role that owns the schema, and the application had become that role. The exemption is the sweep now: it sets a flag in the transaction it runs in. |

For step 6: the routes that change data carry `@Roles` checks already, apart from session, view, click and tag detection routes, which are reads. The ownership checks in the services are confirmed route by route.

## Decisions

| Question | Answer |
|---|---|
| Should editors and admins keep seeing every client? | Yes, as today |
| Tag usage counts include articles a user cannot see (no titles or content). Filter them? | No, left as they are |
| The failing-search list was left to the policies. Move it too? | Yes, 2027-01-01. It is the one read that a connection bypassing the policies turns into a disclosure of other people's stack traces. |

## How it is proved

| Check | What it shows |
|---|---|
| `db/visibility.spec.ts` | Each role produces the filter it should, and the filter is the one the database is asked for |
| `db/visibility.integration.spec.ts` | The same, against a real database, on a **superuser** connection, where the policies do not apply. Everything filtered out here was filtered out by the application. It also holds the rule for the failing-search list. |
| `scripts/verify-roles.js` | The four roles through the API: a curator sees every client, a developer and a viewer see only their grants, a developer cannot open or find another client's article, a viewer cannot write anything, a developer cannot file an article into a client they were not granted, and an administrator sees every failing search while a developer and a viewer see only their own |
| `npm run verify:auth` and the other `verify:*` scripts | The whole API, end to end, on both connection roles |

The integration suite fails (10 of its 23 tests) when the rules are switched off, so it is not a test that passes either way. The two tests for the failing-search list fail when that one filter is removed, on the same connection.

The count was 9 of 20 in the first version of this record, and 21 tests in the suite. Both numbers were wrong: the suite holds 23 tests now, and 10 of them fail when the rules are switched off.

## Risks

- A new query that leaves out the check shows data it should not, with no error. **This is why the rules are in one module**: a query carries them by calling `articleScope`, and the call is visible in the code.
- Role tests are the protection, so add one with every new route that returns data.
- A superuser connection gives the application full database power. Use a limited account in production, even without RLS.
- With the policies gone, the database no longer holds a copy of any rule. A forgotten rule is now a hole with nothing behind it, and the role tests are the only thing that notices.
- The application now runs on the superuser, so the database refuses nothing at all. The one guard that survived was the trigger on the audit log, and it exempted the superuser: the application could rewrite the audit trail. Migration `4_the_audit_log_is_append_only_again` took that exemption away and gave it to the retention sweep instead, so the log is append-only against the application again.

## The policies, dropped

The policies were out of scope when this plan was written, and they were dropped on 2027-01-01, in the migration `2_remove_row_level_security`. The reason is the one in the risks above: two copies of a rule are a copy that can drift, and the copy in the database was the one nobody read.

What the migration does:

| # | Work | Done when |
|---:|---|---|
| 1 | Every policy on every table is dropped, and Row Level Security is switched off on every table that had it | No table has it and no policy is left |
| 2 | The identity role loses `BYPASSRLS` and is granted on the three identity tables only | It can reach `users`, `user_client_access` and `clients`, and nothing else |
| 3 | The `app_*` functions are revoked from `PUBLIC` and granted to the application role | Two of them delete, and they take no argument about who is calling |

The functions stay, because the application calls them: `app_shared_article_ids()` opens the article a share link names, `app_display_names()` gives an article its author, and the rest are the counters and the purge functions. They are `SECURITY DEFINER`, so they work with the policies gone.

What moved into the application with them:

- The audit log. The `audit_log_select` policy admitted administrators only, and the rule is now in the repository that reads it: a reader who is not an administrator is given an empty page.
- The failing-search list. The `search_queries_select` policy admitted a reader's own rows and an administrator's, and the rule is now in the query (step 9 above).

What did not move, because the application already did it:

- Every read of a client, a project or an article. The rules are in [`visibility.ts`](../backend/src/db/visibility.ts) and every query carries them.
- Every child table. Comments, verifications, attachments, revisions, code blocks, share links and bookmarks are filtered by the visibility of the article they hang off.
- The write rules. The routes carry the role guards and the services carry the ownership checks.

Two suites tested the policies rather than the application, and were rewritten to test the application instead: `article-share-links.integration.spec.ts` reads through the repository, and `scripts/verify-search.js` asks the repository what a reader may see. Both fail if the rules are switched off, which is what they are for.

## Out of scope

Dropping the RLS policies. A superuser ignores them, so nothing here depends on it. If they are removed later, do it with a new migration and do not edit the existing ones. Database functions the application calls, such as `app_shared_article_ids`, must stay.

(Superseded on 2027-01-01: the policies were dropped, as described above.)

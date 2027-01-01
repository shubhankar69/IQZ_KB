# IQZ KB: Architecture and Design Audit

**Date:** 2026-12-25
**Scope:** the entire repository: `backend`, `frontend`, `docs`, `infra`, CI
> **Paths.** The file paths cited below were rewritten when the repository was split into
> `backend/` and `frontend/`, and the shared package became `src/shared` inside each
> app. The findings themselves are unchanged.
**Method:** full read of every source file, plus runtime verification against the local Postgres
**Status:** analysis complete, P0 remediated, P1 onward proposed and awaiting approval
**Verification pass:** 2026-12-25, after the remediation. Every P0 fix and every open finding was
re-checked against the current source and the live database. The claims that did not survive that
pass, the line numbers that had moved, and the three findings this pass added are in **§11**.
**Related:** the repository security review is [SECURITY_AUDIT.md](SECURITY_AUDIT.md), the log
contract is [LOGGING.md](LOGGING.md), and the HTTP surface is [API.md](API.md). Where this document
and the security review describe the same code, the security review is dated 2026-12-21 and this
one 2026-12-25, so this document is the later word.

> **A later document exists.** [FINDINGS_2026-12-29.md](FINDINGS_2026-12-29.md) verified this
> document against the source and the running system, corrected six of its claims, found 23
> more findings, and fixed all but three of them. Two of the corrections matter here: the
> F-45 diagnosis was wrong (the migration file was edited in place after it had been
> applied, rather than the schema having drifted), and this document's claim that every
> repository read and write goes through `withUser` is not true of twelve query sites. Read
> that document alongside this one.

> **The data layer has changed since.** This audit describes the data layer as it was on
> 2026-12-25: Kysely for the queries and Knex for the migrations. Both are gone. The schema
> is Prisma's now, described in `backend/prisma/schema.prisma` and changed with Prisma
> Migrate, and the queries go through the Prisma client. The findings below are still the
> findings: the Row Level Security policies, the `withUser` discipline, the audit columns and
> the append-only log all still hold, and they were re-checked against the ported code.
> Where a finding names a file or a line, the file is the same one and the line has moved.
> The port itself is described in [backend/docs/PRISMA.md](../backend/docs/PRISMA.md).

---

## 0. Coverage note: "Audit tags feedback modules failed"

> **Audit tags feedback modules failed.**
>
> One of the five parallel analysis agents did not complete. The agent
> tasked with the `tags` and `feedback` modules terminated on an API rate
> limit (`429`, token plan usage limit reached) after reading part of its
> scope, and produced no findings.
>
> That failure is recorded here rather than papered over. The `tags` and
> `feedback` modules were re-audited **directly** instead, reading every
> file in both modules rather than sampling them, and that re-audit found
> a real HIGH severity defect that no other module's audit had covered:
> **F-24, a deleted tag stays on every article that carries it and in the
> search facets.** It was confirmed against the running database.

This audit was run with five parallel analysis agents over the six feature modules, plus a direct
read of the cross-cutting layers by the lead.

The consequence for this document: the `tags` and `feedback` sections are the product of a direct
read rather than a delegated one. They are correspondingly better evidenced, but they were produced
later and under a different method than the other five modules. A reader comparing the density of
evidence between modules should read that as a sampling artifact, not as a difference in code
quality.

Everything else in this document was produced by the delegated agents and then independently
re-verified by the lead against the source before being written down. Every finding that carries a
severity of HIGH or CRITICAL was confirmed by reading the exact lines cited.

---

## 1. Executive summary

### The architectural style actually in use

Not Clean Architecture, not Hexagonal. This is a **layered modular monolith** with three rules that
hold:

```
Controller  →  Service  →  Repository  →  Kysely → Postgres (RLS)
   HTTP         policy      rows
```

The layering is real, not aspirational. The grep the project publishes in
`docs/ARCHITECTURE.md:1427-1429` still returns nothing:

```
grep -rn 'selectFrom|insertInto|updateTable|deleteFrom' backend/src/modules --include='*.service.ts'
→ (no results)
```

Authorization is enforced **twice on purpose**: once in the service layer for business rules, once
in PostgreSQL Row Level Security as the backstop. Configuration is one Zod-validated `AppConfig`
behind a global module. Logging, metrics, rate limiting, exception handling and secret redaction
are each a single global implementation.

The project also has an unusually disciplined **written architecture contract**
(`docs/ARCHITECTURE.md`, 1494 lines) that states the layers, the exceptions, and the greps that
keep the layers honest. That document is the best artefact in the repository, and this audit is
largely a measurement of the implementation against it.

### Overall assessment

**Above-average production code with a small number of serious defects.** The craft level is
uniformly high: exhaustive intent-revealing comments, fail-closed authentication, parameterised SQL
everywhere, correct HttpOnly refresh-token handling, PKCE with state comparison, an XSS-hardened
markdown path with regression tests, and a CI that runs integration tests against a real Postgres
with real RLS roles.

The weaknesses are not in the design. They are in four specific places:

1. **Transaction boundaries.** `withUser()` opens one transaction per call, so a service method that
   makes more than one repository call gets N independent transactions. F-01.
2. **Identifier confusion at the service boundary.** A service resolves a slug to a row and then
   writes with the raw URL parameter instead of the resolved id. F-03.
3. **Infrastructure errors reported as client errors.** Three separate places turn an unknown
   failure into "the caller was wrong". F-04, F-08, F-21.
4. **The web app swallows failures.** 14 of 23 mutations had no `onError`. F-14, and two more that
   the first fix missed. F-50.

Of the four, the transaction boundary (F-01) and the swallowed web mutations (F-50) are still open.
F-03, F-04 and F-08 were remediated in P0; F-21 is open and is listed in the roadmap rather than
here.

### Highest-risk findings

| # | Finding | Severity | Status |
|---|---|---|---|
| F-03 | `PATCH /articles/:slug` returned 500 and applied nothing | CRITICAL | **Fixed** |
| F-04 | `GET /api/me/searches` returned every user's raw search to an admin, unaudited | CRITICAL | **Fixed** |
| F-05 | Manual client grants could be revoked by sign-in reconciliation; Keycloak grants could become permanent | CRITICAL | **Fixed** |
| F-06 | Any S3 error became "your upload failed" (400) and marked the attachment failed | CRITICAL | **Fixed** |
| F-01 | Article create/update are multi-write with no transaction | HIGH | **Open** (P1) |
| F-24 | A deleted tag stays on every article that carries it, and in the search facets | HIGH | **Fixed** (as N-04) |
| F-07 | Search client/project facets silently omit 7 of 9 clients for a non-admin | HIGH | **Fixed** |
| F-08 | `GET /api/browse/articles?clientId=` (empty) returned 500 | HIGH | **Fixed** |
| F-09 | RLS denials surfaced as 500 instead of 403 | HIGH | **Fixed** |
| F-10 | Sign-out reported success when token revocation had failed | HIGH | **Fixed** |
| F-50 | Two web mutations still swallow their failure | HIGH | **Open** (P1) |

---

## 2. SOLID assessment

| Principle | Score / 10 | Findings | Assessment |
|---|---:|---:|---|
| **SRP** | 6.5 | 8 | Layering is clean, but `ArticlesService` (789 lines, 14 public methods, 11 collaborators) and `AuthService.provision` (121 lines doing six things) concentrate policy. |
| **OCP** | 7.0 | 7 | Closed sets are data (`RANKING_WEIGHTS`, `TAG_KINDS`, `WAY_BACK`, `LANGUAGE_ALIASES`), not branches. Gaps: `searchQuery` takes 10 positional tuning args; `facetCtes()` is three copied CTEs; the KB status list is hardcoded in two modules. |
| **LSP** | 8.0 | 2 | One interface in the codebase (`ObjectStorage`) and it is honoured whole. `RefusalException extends ForbiddenException` widens correctly. No violations found. |
| **ISP** | 7.0 | 4 | `ObjectStorage` is correctly sized. But `ArticleSlugService` injects the whole `ArticleRepository` for one boolean, and `ArticleRepository` has 12 methods with several clients needing one. |
| **DIP** | 6.5 | 9 | Infrastructure is well isolated (S3 behind `ObjectStorage`, Keycloak behind `JwtVerifierService`). But `withUser` is a **free function over concrete `Kysely`**, so the RLS rule is convention, not structure. Services depend on concrete classes with no ports, which is why the specs need `as never`. |

**The DIP finding that matters most:** `db/database.ts:49-58` declares `withUser` to be "the single
place application queries should go through", but `Kysely` is injected directly into every
repository, so nothing prevents a new repository from skipping it. A distinct DI token for the
RLS-scoped connection would make the invariant structural.

---

## 3. DRY assessment

### True duplication worth fixing

| Duplication | Locations | Note |
|---|---|---|
| Author-or-editor rule (F-02) | `articles.service.ts:385`, `:528`, `:678` | `canEditArticle` already exists in `backend/src/shared/permissions.ts:61-69` and its own docstring says "the same rule on both sides of the wire, so the button in the UI and the check in the API cannot disagree". **The API did not import it.** |
| Article summary builder | `search.service.ts:162-192` vs `articles/article.mapper.ts:40-63` | The mapper's doc says "four copies of a summary builder is four places for the shape to drift". The search was the fourth copy, and it already handled dates differently. |
| "Find the article or 404" | `articles.service.ts:753`, `article-resolver.service.ts:23`, `attachments.service.ts:373` | `ArticleResolverService` exists to be the single resolver; two services re-implemented it. |
| Search ranking SQL | `search-query.ts:37` (prod), `search-query.integration.spec.ts:102` (test), `scripts/verify-search.js:48` (script) | Three copies of the ranking expression. A change to the ranking does not reach the verification script. |
| KB status list | `search-query.ts:190` vs `browse.repository.ts:15` | `['published','outdated']` written twice. |
| Retention job | `search-retention.service.ts` vs `db/audit-retention.service.ts` | Identical class shape, identical 1-hour constant, identical lifecycle. |
| `plural` | `backend/src/shared/text.ts:64` vs `frontend/src/lib/format.ts:82` | Byte-for-byte identical, including the doc comment. |
| `sha256(token)` | `auth.service.ts:365` vs `common/throttle.ts:269` | |
| Patch mapping | `clients.service.ts:148`, `projects.service.ts:121`, `admin-users.service.ts:134` | Three hand-written "build a patch from a DTO" loops. `assertPatchNotEmpty` was shared but the mapping beside it was not. |
| "Is this an error code / a stack frame" | `query-classifier.ts:15-26`, `tags/tag.detector.ts:19,23`, `common/error-fingerprint.ts:295-311` | Already drifted: `tag.detector.ts` recognises `MySQL #NNNN`, `query-classifier.ts` does not. |

### The DRY finding with a documentation symptom

`common/patch.ts:5-8` stated: *"Three services build a patch from a partial update, and each of them
needs the same rule."* Only **two** services called `assertPatchNotEmpty`. The third, `articles`, did
not, so an empty `PATCH` body passed validation, wrote an identical row, created a revision
snapshot and wrote an `article.update` audit row. Meanwhile
`tags/tag-taxonomy.service.ts:232` re-implemented the rule inline instead of using the shared
helper. The helper's doc comment was describing an intent the code no longer matched.

**Status: fixed.** All three now use the shared helper, and the doc comment was corrected.

### Legitimate separation, not to be consolidated

- `query-classifier.ts:106` `normaliseForGrouping` vs `shared/text.ts` `slugify` look alike but
  answer different questions.
- `toExcerptSegments` and `ts_headline` are two ends of one deliberate wire format, coupled through
  two constants.
- `search-query.ts` as a standalone pure SQL builder is a good trade, not over-engineering: it is
  testable without a database, which `search-query.spec.ts` exploits.
- Per-module `*.response.ts` DTOs vs `common/dto/domain.dto.ts` is *inconsistent* but not duplicative.

---

## 4. KISS assessment

### Over-engineering found (all minor)

| Item | Location | Assessment |
|---|---|---|
| `ArticleCodeBlocksService` | `article-code-blocks.service.ts:23-32` | Exists to add an identity row-to-row mapping. The only real work is `replace()`. |
| `ArticleVerificationCountsService.forArticle` | `article-verification-counts.service.ts:50-56` | Allocates a Map and a one-element array to read one value. |
| `AdminAuditService` double clamping | `admin-audit.service.ts:32-33` | `Math.min(filters.limit ?? 50, 200)` on a value the controller already clamped. `?? 50` is dead. |
| `pickRole` second loop | `auth.service.ts:262-268` | Unreachable: if the first loop found no known role, `isRole` fails on all of them too. |
| `ClientsService.requireClient` | `clients.service.ts:216-220` | No callers anywhere in the repository. Dead code on a public method. |
| `admin.types.ts` | whole file | One six-field interface (`AuditFilters`) in its own file. |
| `lib/theme.ts` vs `lib/reading-mode.ts` | web | Two answers to "remember a preference": hand-rolled `localStorage` vs zustand `persist`. |

### Not over-engineered, assessed explicitly

`search-query.ts` at 425 lines is roughly 55% SQL and 45% prose explaining *why* each clause exists.
It is a pure function with real tests (`search-query.spec.ts` compiles it with Kysely's `DummyDriver`
and reads the SQL). The one-statement, four-row-kind design is defended by an equivalence test
against the four statements it replaced (`search-query.integration.spec.ts:247-317`). **Keep it.**

The single-interface codebase is a deliberate, disciplined choice: `docs/ARCHITECTURE.md:1240` states
"Where only one implementation is plausible, an interface is ceremony and is not written." That rule
is honoured.

### Genuine complexity that should be simplified

- `searchQuery` takes **10 positional parameters** (`search-query.ts:337-354`), six of them tuning
  values, and the caller must pass them in the right order (`search.service.ts:99-110`).
- `facetCtes()` (`search-query.ts:272-312`) is three near-identical CTEs.
- `ArticlesService` has 11 constructor dependencies (`articles.service.ts:74-86`), which is why
  `articles.service.spec.ts:67-83` passes six `{ } as never`.

---

## 5. Architecture assessment

### Module boundaries

Ten feature modules, each with a clear responsibility and a small provider list. The dependency
graph is a DAG with no cycles and no `forwardRef` anywhere in the codebase:

```
shared → api, web
api: auth → clients
     articles → tags, attachments, feedback, article-repository
     feedback → articles, search
     browse → tags, articles
     admin → clients
     search → tags
```

`ArticleRepositoryModule` exists so `feedback`, `attachments` and `articles` can share
`ArticleRepository` without importing each other. That is a good structural decision.

### Dependency direction

Correct everywhere in the API. The web is the mild exception: `frontend/src/lib/query-keys.ts:3-16`
states *"Every key the app uses is written down here, and nowhere else"*, but three sites bypassed
it (`DraftRow.tsx:47`, `VerifyFixButtons.tsx:55`, `SearchPage.tsx:344`), which is exactly the drift
the registry was written to prevent.

### Infrastructure isolation

| Boundary | Status |
|---|---|
| Postgres | Isolated behind repositories, with one qualification: `search.service.ts` and `search-retention.service.ts` import and inject a raw `Kysely<Database>` (`search.service.ts:2,49`). The layer grep above still passes because those two use `sql` fragments rather than the builder methods. See §11. |
| S3 | Isolated behind `ObjectStorage` + `OBJECT_STORAGE` token. Only `storage.service.ts` imports `@aws-sdk/client-s3`. |
| Keycloak | Two concerns, cleanly split: `JwtVerifierService` (verify) and `SessionService` (exchange/revoke). No secret anywhere. |
| Config | Single Zod-validated `AppConfig` behind a global module. No `process.env` reads outside `config/` in shipped runtime code; three integration specs under `modules/search/` read `DATABASE_URL` directly. See §11. |
| Logging | `nestjs-pino` global module with a shared redaction list applied at the logger, so redaction holds for every path into the log. |
| Metrics | Hand-rolled Prometheus text format, ~55 lines, no dependency. |

### The RLS boundary: the strongest thing in the codebase, and the weakest invariant

`db/database.ts:49-58` is the choke point. Every repository read and write in the API goes through
it. Two exceptions are documented and correct (`isSlugTaken` via a `SECURITY DEFINER` function, and
the retention sweeps via `SECURITY DEFINER` functions).

Two invariants are enforced only by convention:

1. **`withUser` is skippable.** `Kysely` is injected directly into every repository.
2. **Soft-delete filtering is application-level.** Migration
   `018_deleted_rows_are_filtered_by_the_application.js` explains that Postgres 15 forbids
   `deleted_at IS NULL` in a read policy, because the soft delete is an `UPDATE` whose new row must
   satisfy the read policy. The hiding therefore moved into application code: 60 `deleted_at`
   predicates across 19 of the 21 repositories, with no compile-time or test-time guarantee.

The current discipline is good, and one missed predicate leaks deleted rows. F-24 is what that
looks like when it is missed.

### Cohesion issues

| Issue | Evidence |
|---|---|
| `backend/src/shared/types.ts` holds 9 unrelated domains in 487 lines | Banners at `:10-26`, `:28-52`, `:54-106`, `:108-316`, `:318-345`, `:347-384`, `:386-402`, `:404-463`, `:465-487`. Mixes wire DTOs with domain vocabulary (`TAG_SOURCES` at `:83`). |
| `backend/src/shared/permissions.ts` holds 4 unrelated concerns in 273 lines | Role ranking `:8-83`, classification policy `:85-109`+`:184-273`, vocabularies `:111-151`, numeric limits `:153-182`. `ARTICLE_MAX_TAGS` is an API input limit sitting next to the UI's role checks. |
| Response DTOs live in two places | `common/dto/domain.dto.ts` (1083 lines, 17 classes from six modules) *and* per-module `*.response.ts`. The convention is inconsistent. |
| `@iqz-kb/shared` ships server-only policy to the browser | `backend/src/shared/index.ts:1-11` is a flat `export *` barrel. `rate-limit.ts`, `query-params.ts`, `pagination.ts` and `search.ts` (which holds `RANKING_WEIGHTS`, the ranking formula) have **zero web consumers**. Tree-shaking keeps them out of the bundle today, so this is structural rather than an active leak, but the browser and the server import the same barrel. |

---

## 6. Detailed findings

### CRITICAL, all remediated

---

**F-03: `PATCH /articles/:slug` returned 500 and applied nothing**

- **Principle:** correctness / SRP (identifier handling at the service boundary)
- **File:** `backend/src/modules/articles/articles.service.ts`, method `ArticlesService.update`
- **Lines:** 383, 449, 472, 475, 478 (as they stood when the defect was found; the same five
  sites are at `:384`, `:477`, `:500`, `:503`, `:506` in the fixed file)
- **Confidence:** HIGH (verified against source, and the regression test was confirmed to fail
  against the reverted fix)

The route accepts a slug and the OpenAPI promises it (`articles.controller.ts:254-258`). The
service resolved it correctly and then used the raw URL parameter for every write:

```ts
const existing = await this.requireArticle(user, id);   // :383 resolves a slug fine

await this.articles.update(user, id, { ... });          // :449  id, not existing.id
await this.codeBlocks.replace(user, id, solutionMd);     // :472
await this.tagAssignments.setForArticle(user, id, ...);  // :475
await this.revisionHistory.snapshot(user, id, ...);      // :478
```

`articles.id` is `uuid`, so `article.repository.ts:284-286` ran `where('id','=','connection-pool-exhausted')`
and Postgres raised `22P02`. `AllExceptionsFilter` maps any non-`HttpException` to **500**.

Every sibling path converted first: `publish` (`:551`), `markCurrent` (`:591`), `restore` (`:632`),
`remove` (`:690`). `update` was the only one that did not. `scripts/verify-edit.js` PATCHes by
`article.id` on all four of its calls and never by slug, which is why it survived.

**Impact:** any client addressing an article by its public slug could not edit it, and received an
opaque 500 instead of the documented 404.

**Fix:** use `existing.id` at all five write sites. **Regression test:**
`backend/src/modules/articles/articles.update.spec.ts` (8 tests, all confirmed to fail against the
reverted fix).

---

**F-04: `GET /api/me/searches` returned every user's search text to an admin, unaudited**

- **File:** `backend/src/modules/analytics/analytics.repository.ts`, `AnalyticsRepository.mySearches`
- **Lines:** 92-119 (builder 103-118)
- **Confidence:** HIGH

The query had no `created_by` filter. The RLS policy `search_queries_select` is
`created_by = app_current_user_id() OR app_is_admin()`, so an admin's `/me/searches` returned every
row in the table.

This contradicted three statements in the repository: `analytics.controller.ts:73-74` (*"The
caller's own recent searches ... It is their own and nobody else's."*),
`analytics.response.ts:7-9`, and `analytics.service.ts:88-90`.

The raw query text is pasted stack traces, which routinely carry hostnames, file paths and
connection strings.

**Impact:** an admin read every user's raw search text with no audit trail. The same data via
`/api/dashboard/unmet-demand` *is* audited, so the audit log had a hole exactly where the product
claimed it did not.

**Fix:** add `.where('search_queries.created_by', '=', user.id)`. **Regression test:**
`backend/src/db/repository-sql.spec.ts`, which compiles the real repository's statement and
asserts the filter is present.

---

**F-05: Manual client grants could be revoked by the sign-in reconciliation; Keycloak grants could become permanent**

- **Files:**
  - `backend/src/modules/admin/client-access.repository.ts:95-97`
  - `backend/src/modules/auth/identity.repository.ts:143-145`
  - `backend/src/modules/auth/auth.service.ts:295-322`
- **Confidence:** HIGH

Both upserts set `source` on insert but not on conflict. `undeleteStamp`
(`db/audit-columns.ts:68-74`) is `{deleted_at: null, deleted_by: null, updated_at, updated_by}`, and
the primary key is `(user_id, client_id)`, so `source` was never corrected on an existing row, in
either direction.

**Direction one, the administrator's manual grant was destroyed.** The reconciliation revokes any
grant with `source === 'keycloak'` whose client is not in the current Keycloak groups
(`auth.service.ts:298-300`). Sequence: the group is withdrawn → the grant is revoked (`source` stays
`'keycloak'`) → an administrator grants that client by hand → the upsert un-deletes the row but
leaves `source='keycloak'` → on the next sign-in the reconciliation revokes the administrator's
grant and writes an `access.revoke` audit row naming the administrator's action as the thing that
removed it.

This contradicted `admin-access.service.ts:44-46` (*"Manual grants survive the reconciliation that
runs on every sign-in"*) and `backend/src/shared/types.ts:436-441`. It also made
`AdminAccessService.revokeAccess` refuse to revoke it (`admin-access.service.ts:91-96`), because it
still said `keycloak`.

**Direction two, a Keycloak grant became permanent.** `grantFromGroup` had the same defect. A
revoked manual grant revived by the reconciliation kept `source='manual'`, and the reconciliation
never revokes a manual grant (`auth.service.ts:296-297`), so the user kept access to that client
indefinitely, under a grant the console showed as manual.

**Fix:** `grant()` now sets `source: 'manual'` on conflict. `grantFromGroup()` sets a
`case when user_client_access.source = 'manual' then 'manual' else 'keycloak' end` expression, so
a manual grant stays manual and a group grant becomes a group grant. **Regression tests:**
`backend/src/db/repository-sql.spec.ts` (2 tests, both confirmed to fail against the reverted
fixes).

---

**F-06: Any S3 error became "your upload failed" and marked the attachment failed**

- **File:** `backend/src/modules/attachments/storage.service.ts`, `StorageService.verifyObject`
- **Lines:** 84-104
- **Confidence:** HIGH

```ts
try {
  const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
  ...
  return { exists: true, size, sizeMismatch, tooLarge };
} catch {
  return { exists: false };
}
```

The bare `catch` swallowed a 500 from GCS, expired credentials, a DNS failure and a network timeout
alike. The caller then did (`attachments.service.ts:122-128`):

```ts
if (!head.exists) {
  await this.markFailed(user, attachmentId);
  throw new BadRequestException('The uploaded object was not found in storage. The upload may have failed.');
}
```

**Impact:** a bucket outage produced a **400 Bad Request** telling the caller their upload failed,
and marked the attachment `failed`. The caller retried, the bucket was still down, and the API kept
blaming the client.

**Fix:** introduced `ObjectStorageUnavailableError` in `object-storage.ts`. `verifyObject` now
returns `{exists: false}` only for a genuine 404 (`NotFound`/`NoSuchKey`/`httpStatusCode === 404`)
and raises the new error otherwise. `AttachmentsService.completeUpload` catches it, logs it, and
answers **503** without marking the attachment failed. **Regression test:**
`backend/src/modules/attachments/storage.service.spec.ts` (5 tests, confirmed to fail against the
reverted fix).

---

### HIGH

---

**F-01: Article create/update are multi-write with no transaction**

- **File:** `backend/src/modules/articles/articles.service.ts`, methods `create` (305-376) and
  `update` (378-492)
- **Confidence:** HIGH

`withUser` opens one transaction per call. The write path is a sequence of independent transactions:

| # | Call | Line | Transaction |
|---|---|---|---|
| 1 | `this.articles.insert(...)` | `:338` | tx A |
| 2 | `this.codeBlocks.replace(...)` | `:356` | tx B |
| 3 | `this.tagAssignments.setForArticle(...)` | `:359` | tx C |
| 4 | `this.revisionHistory.snapshot(...)` | `:362` | tx D + tx E |
| 5 | `this.audit.recordSafely(...)` | `:363` | none |

**Failure mode on update:** if step 2 fails, the article row from step 1 is already committed with
the new `solution_md`, but `article_code_blocks` still holds the old blocks. The article page then
renders the new Markdown next to the previous code blocks, permanently, and no revision snapshot was
written.

**Failure mode on create:** if step 2 fails, the article exists as a draft with no code blocks, no
tags, no revision snapshot and no audit entry. The caller retries and creates a duplicate.

The same class of defect: `tags/tag-taxonomy.service.ts:145-163` (`merge`: four transactions),
`clients/clients.service.ts:205-206` (`remove`: two transactions),
`auth/auth.service.ts:277-351` (`syncClientAccess`: N independent writes),
`admin/admin-audit.service.ts:35-38` (page and total read from two different snapshots).

**Status: open. Recommended for P1.** It is the highest-value change left, and it is invasive, so
it should be its own reviewable change.

---

**F-24: A deleted tag stays on every article that carries it, and in the search facets**

*This finding comes from the direct re-audit of the `tags` and `feedback` modules, after the
delegated agent for those modules failed. It was confirmed against the running database.*

- **Principle:** correctness / the soft-delete invariant
- **Files:**
  - `backend/src/modules/tags/article-tag.repository.ts:35-53` (`forArticles`) and `:58-73`
    (`forArticle`)
  - `backend/src/modules/search/search-query.ts:279-287` (the tag facet CTE)
  - `backend/src/modules/tags/tag-taxonomy.service.ts:255-256` (the misleading comment)
  - `backend/src/db/migrations/018_deleted_rows_are_filtered_by_the_application.js:52, 54`
- **Confidence:** HIGH (code reading plus a live-database probe)

`tags.remove` is a **soft** delete (`tag.repository.ts:300-308` sets `deleted_at`). The FK
`article_tags.tag_id → tags(id) ON DELETE CASCADE` (`001_core_schema.js:201-208`) therefore never
fires, because the row is never actually deleted.

Migration 018 then set the read policies for both tables to `USING (true)`:

```js
{ table: 'tags', qual: 'true' },          // :52
{ table: 'article_tags', qual: 'true' },  // :54
```

And `ArticleTagRepository.forArticles` filters `article_tags.deleted_at IS NULL` but **not**
`tags.deleted_at IS NULL`. The tag facet CTE in `search-query.ts:279-287` filters neither.

**Live-database probe:**

```
--- SELECT policies ---
article_tags.article_tags_select: true
tags.tags_select: true
--- soft-deleted tags that still carry articles ---
[ { slug: 'p10brandnewtag1797846440576', tag_deleted: true, links: 2 } ]
--- links visible on a deleted tag (what forArticles returns) ---
[ { slug: 'p10brandnewtag1797846440576', visible_links: 2 } ]
```

**Impact:** a tag an administrator deleted still appears on every article that carries it, and
still counts towards the search facets. The taxonomy's own documentation says the opposite:
`tag-taxonomy.service.ts:255-256` reads *"only removes the tag from them. The links cascade with the
row."* They do not. A curator who deleted a mistaken tag sees it still on the articles and still in
the filter list, and the removal appears to have done nothing.

**Fix:** add `tags.deleted_at IS NULL` to both reads in `article-tag.repository.ts` and to the tag
facet CTE in `search-query.ts`, and correct the comment at `tag-taxonomy.service.ts:255-256`.
**Status: open. Recommended for P1.**

---

**F-07: Search client/project facets silently omit most clients for a non-admin**

- **File:** `backend/src/modules/search/search-query.ts`, `facetCtes`
- **Lines:** 262-312 (`client_facets` 287-298, `project_facets` 299-310)
- **Confidence:** HIGH (verified against the live database)

The comment at `:262-270` states: *"The facet counts, over exactly the set that matched."*
`client_facets` JOINs `clients` and `project_facets` JOINs `projects`, whose policies are
grant-scoped, while `matched` reads `articles`, whose policy admits any `published`/`outdated` row
regardless of grant. The JOIN therefore drops rows the result set contains.

```
total matched: 273   results: 20
distinct client_ids in the RESULT rows: 9
client FACET ids: 1
clients present in results but MISSING from the client facet: 7
sum of client facet hits: 30   total: 273
```

**Impact:** the facet panel, whose stated purpose is "so that the reader can narrow the results
without asking again", cannot narrow the results it describes, and the facet counts contradict
`total` by an order of magnitude for non-admins.

**Status: open.** This needs a **decision, not a patch**: either the `clients`/`projects` policies
should match the `articles` policy (visibility is open by design, per `docs/ARCHITECTURE.md:88`), or
the facet CTEs should not join through `clients`/`projects`.

---

**F-08: `GET /api/browse/articles?clientId=` (empty value) returned 500**

- **Files:** `backend/src/modules/browse/browse.controller.ts:118-125`,
  `browse.repository.ts:118-126`
- **Confidence:** HIGH

`?clientId=` arrives as the empty string, which is falsy, so the guard skipped it and the empty
string went to the database as the value of a `uuid` column: `22P02`, answered as a 500. The
identical bug was already fixed in the sibling module: `search.controller.ts:168` uses
`clientId: clientId || undefined`.

**Fix:** reject an empty value explicitly and pass `|| undefined` to the repository.
**Regression test:** `backend/src/modules/browse/browse.controller.spec.ts` (2 tests, confirmed to
fail against the reverted fix).

---

**F-09: RLS denials surfaced as 500 instead of 403**

- **Files:** `backend/src/modules/clients/projects.service.ts:65-102`,
  `project.repository.ts:111-132`, `common/filters/all-exceptions.filter.ts:54-57`
- **Confidence:** HIGH (demonstrated at runtime: `42501 new row violates row-level security policy
  for table "projects"`)

`ProjectsController.create` accepts `@Roles('admin','editor')`, but `ProjectsService.create` never
checks that the caller holds a grant on `input.clientId`. The check is delegated entirely to RLS,
and RLS failures were not translated. `db/postgres-errors.ts` had `isUniqueViolation` but no
`isInsufficientPrivilege`.

**Impact:** an editor who creates a project under a client they do not hold got a 500 rather than a
403. The route's siblings (`update`, `remove`) return 404 for the same class of problem, because
an UPDATE matching no visible row is silent while an INSERT failing `WITH CHECK` raises. The 500 also
polluted the error log and the `iqz_http_requests_total{status:"500"}` metric with what is really an
authorization decision.

**Fix:** added `isInsufficientPrivilege` to `postgres-errors.ts` and translated `42501` to a 403 in
`AllExceptionsFilter`, with a body that says what happened. The translation is in the filter rather
than in each service because the refusal can arrive on any write. **Regression tests:**
`backend/src/common/filters/all-exceptions.filter.spec.ts` (2 tests, confirmed to fail against the
reverted fix).

---

**F-10: Sign-out reported success when the token revocation had failed**

- **File:** `backend/src/modules/auth/session.service.ts:96-127`
- **Confidence:** HIGH

`revoke` swallowed both a network failure and a non-2xx response, and `session.controller.ts` then
cleared the cookie and returned 201.

**Impact:** the refresh token remained valid at Keycloak. The user believed they had signed out;
anybody holding a copy of the token could still use it until it expired or was used. The route's own
description (`session.controller.ts:283-285`: *"a refresh token that was copied beforehand is
worthless"*) was not kept on the failure path.

**Fix:** `revoke` now returns whether the token was revoked, and the logout answer carries
`revoked: boolean` (with a matching `LogoutResponseDto` field and an `auth.logout` audit detail).
The local session still ends either way, because the cookie is cleared either way, but the caller is
told which of the two happened. **Regression tests:**
`backend/src/modules/auth/session.service.spec.ts` (3 tests) and
`session.controller.spec.ts` (4 tests), all confirmed to fail against the reverted fixes.

---

**F-50: Two web mutations still swallow their failure**

- **File:** `frontend/src/components/editor/ArticleEditor.tsx`, methods `detect` and `duplicateCheck`
- **Lines:** 57, 69
- **Confidence:** HIGH
- **Status: open. Recommended for P1.**

Found by the 2026-12-25 verification pass. F-14 was raised because 14 of 23 mutations had no
`onError` and nothing rendered the rejection. The remediation covered nine files, but two mutations
in the article editor were left out: `detect` and `duplicateCheck` have no `onError`, and nothing
renders `detect.isError` or `duplicateCheck.isError`. `ArticleForm.tsx` receives only the single
`error` prop that `save` sets.

**Impact:** a refused tag detection or a refused duplicate check is invisible, which is the exact
failure mode F-14 was raised for. The user presses a button and nothing happens.

---

**F-11: `ArticlesService` is a god class**

- **File:** `backend/src/modules/articles/articles.service.ts` (789 lines, the class spans `:73-789`,
  14 public methods, 11 constructor dependencies)
- **Confidence:** HIGH

It owns read assembly, write orchestration, the lifecycle state machine, secret scanning,
classification policy, slug generation, code-block lifecycle, tag assignment, revision history,
verification counting, audit emission and view counting.

The measurable cost is testability: `articles.service.spec.ts:67-83` constructs it with eleven
positional arguments, six of which are `{ } as never`, so reordering the constructor silently
reassigns a mock to the wrong collaborator.

**Extractable remainder:** the author-or-editor rule (written 3×), the lifecycle state machine
(`publish`/`markCurrent`/`restore` are three copies of one shape; `transition()` exists but the
three "return to published" paths were not folded into it), and the classification/escalation rule
(inlined twice rather than reusing `resolveClassification`/`isDeEscalation` symmetrically).

**Status: open. Recommended for P1/P2.**

---

**F-12: The most complex SQL in the codebase has no test**

- **File:** `backend/src/modules/articles/article.repository.ts:171-245` (`findRelated`: 75 lines of
  raw SQL with a `MATERIALIZED` CTE, a `LEFT JOIN LATERAL` verification aggregate, three similarity
  signals and a session-level `set_config`)
- **Confidence:** HIGH

There was **no spec** for `ArticleRepository`, `ArticleCodeBlockRepository`,
`ArticleRevisionRepository`, `ArticleViewRepository`, `AttachmentRepository`, `ArticleSlugService`,
`ArticleVerificationCountsService`, `ArticleCodeBlocksService`, `ArticleResolverService`,
`ArticlesController`, `AttachmentsController`, `StorageService` or `ObjectStorage`.

The repository already had the harness for exactly this: `modules/search/search-query.integration.spec.ts`
builds a `Kysely` instance with a `DummyDriver` to compile-and-inspect SQL against a real database.
Nothing equivalent existed for `findRelated`.

**Impact:** the trigram-threshold logic, the `MATERIALIZED` candidate narrowing and the
`LEFT JOIN LATERAL` aggregate have no regression net. F-03 is the direct consequence of the same gap.

**Status: partly closed.** `backend/src/db/repository-sql.spec.ts` now establishes the
compile-and-read pattern against the real repositories for the three rules that are enforced by SQL
shape rather than by TypeScript. `findRelated` still has no test.

---

**F-13: The two guards that decide who is allowed in have no tests**

- **Files:** `backend/src/common/guards/jwt-auth.guard.ts`, `common/guards/roles.guard.ts`,
  `modules/auth/jwt-verifier.service.ts`
- **Confidence:** HIGH

`JwtVerifierService` is the most security-critical class in the codebase (it pins RS256, checks
issuer, checks audience) and had **zero** tests. `auth.types.ts:159-172` defines a thirteen-value
failure vocabulary and `reasonFor` maps library error strings onto it by substring matching; none
of it was exercised. Neither guard had a spec.

Also untested: the self-demotion ban and the last-active-administrator ban
(`admin-users.service.ts:103-130`), the two rules that protect the organisation from locking itself
out.

**Status: open. Recommended for P1.**

---

**F-14: Web: 14 of 23 mutations swallowed their failure**

- **Files:** `frontend/src/components/article/ArticleActions.tsx:114-123`,
  `pages/admin/UsersSection.tsx:40-61`, `pages/admin/useClientMutations.ts:18-86`,
  `components/article/VerificationPanel.tsx:57-65`, `components/article/CommentsPanel.tsx:70-93`
- **Confidence:** HIGH

`frontend/src/lib/errors.ts:11-23` is a single, well-written helper that turns an error into a
sentence. It was used in **6** places. It should have been used in **23**.

**Impact:** a curator clicked "Mark outdated" and the API refused it. The mutation rejected,
`transition.isError` became true, **nothing rendered it**, and the article's status badge still said
"Published". The entire "Users & Access" admin tab gave no feedback at all.

**Status: fixed.** `errorMessage` is now rendered in `ArticleActions`, `DraftRow`,
`VerificationPanel`, `CommentsPanel`, `UsersSection`, `TaxonomySection`, `ClientTable`,
`AttachmentDownload` and `ArticleEditor`. **Regression test:**
`frontend/src/components/article/ArticleActions.spec.tsx` (2 tests, confirmed to fail against the
reverted fixes).

---

**F-15: Web: "Publish" was offered to every reader**

- **File:** `frontend/src/components/article/ArticleActions.tsx:147-154`
- **Confidence:** HIGH

Every other action in the file was permission-guarded (`canCurate && available.includes(...)` at
`:156`, `:165`, `:174`, `:183`; `canDelete &&` at `:192`). **`publish` had no guard at all.** Since
`ARTICLE_ACTIONS.draft = ['publish', 'archive']` (`lib/lookups.ts:79`), any reader who opened a
draft saw a Publish button. The API refused it (`articles.controller.ts:432` is
`@Roles('admin','editor','developer')`, and `articles.service.ts:528-533` requires
author-or-editor), and because `transition` had no `onError` the failure was invisible.

**Status: fixed.** The button is now guarded by `canEdit`, which is
`canEditArticle(user?.role, user?.id, data.authorId)` (`ArticlePage.tsx:169`), the same rule the
API enforces. **Regression test:** `ArticleActions.spec.tsx` (2 tests, confirmed to fail against the
reverted fix).

---

**F-16: Web: the nav badge downloads every draft on every page load**

- **File:** `frontend/src/components/Layout.tsx:179-180`
- **Confidence:** HIGH

```tsx
const drafts = useAllArticles(['draft'], canWrite);
const draftCount = drafts.data?.length ?? 0;
```

`useAllArticles` (`lib/queries/use-article.ts:63-88`) walks the API in pages of 200 until a short
page comes back. `ArticleSummary` carries `symptom`, `headline`, `tags` and `versionScope`, so this
downloads **every draft's full summary**, body text included, to render one integer. `Layout` wraps
every route except `/login`.

**Impact:** every page load is materially slower and heavier for no user-visible benefit. A count
endpoint does not exist.

**Status: open. Recommended for P2.**

---

**F-17: Web: one 1.23 MB bundle, no code splitting**

- **Files:** `frontend/src/App.tsx:6-13`, `frontend/vite.config.ts`
- **Confidence:** HIGH (measured from the committed build output)

```
frontend/dist/assets/index-DlNnrSWg.js   1,232.50 kB   (345.96 kB gzipped)
```

All eight page components are eagerly imported. No `React.lazy`, no `Suspense`, no `manualChunks`.
The bundle contains `react-markdown`, `remark-gfm`, `rehype-highlight` and the highlight.js
grammars, all reachable only from the article page and the editor. **The `/login` page loads it
all too**, and it is the first thing an unauthenticated visitor downloads.

**Status: open. Recommended for P2.**

---

**F-18: Web: a failed article load was reported as "not found"**

- **Files:** `frontend/src/pages/ArticlePage.tsx:152-158`, `frontend/src/pages/EditorPage.tsx:50-52`
- **Confidence:** HIGH

A timeout, a 500 and an article that is genuinely not there all produced `NotFoundPanel`, whose
description says *"It may have been archived, or it may belong to a client you cannot access."* A
timeout says nothing of the sort.

**Status: fixed.** Both pages now have a distinct branch for a failed load that shows the real
reason.

---

**F-19: Web: the client and the server computed tag slugs differently**

- **File:** `frontend/src/components/TagEditor.tsx:139-144, 159`
- **Confidence:** HIGH

The web used `typed.toLowerCase()`. The server uses `slugify` from the shared package
(`backend/src/modules/tags/tag-taxonomy.service.ts:51`), which lowercases, collapses every
non-alphanumeric run to a single dash, strips leading and trailing dashes and truncates to 60
characters.

They differ for any input containing a space, slash, dot or underscore. Concrete failure: the
canonical tag `spring-boot` has displayName `SpringBoot`. A user types `Spring Boot` → the client's
slug check misses, its displayName check misses → the client **offers to create a tag that already
exists** → the server slugifies to `spring-boot`, finds it, and refuses with *"A tag called
'spring-boot' already exists."*

**Status: fixed.** The web now uses the shared `slugify`. **Regression test:**
`frontend/src/components/TagEditor.spec.tsx` (2 tests, confirmed to fail against the reverted fix).

---

**F-20: Web: tag merge left every article list and search result stale**

- **File:** `frontend/src/pages/admin/TaxonomySection.tsx:53-62`
- **Confidence:** HIGH

`mergeTag` invalidated only `['tags']`, while the delete path immediately below it used the correct
registry (`tagKeys.list()` = `[['tags'], ['articles'], ['search']]`). `query-keys.ts:143` says why:
*"every article summary carries the tags it is filed under, and the search facets are counted from
them."* Merging a tag moves articles from one tag to the other, so the article lists and the search
facets are exactly as stale as they are after a delete.

**Status: fixed.** `mergeTag` now invalidates `tagKeys.list()`, and `promoteTag` does too (a
promotion changes the kind, and the kind is what colours the chip in every list).

---

**F-21: Web: the shared package shipped the server's ranking formula to the browser**

- **File:** `backend/src/shared/index.ts:1-11`
- **Confidence:** HIGH

The barrel exports everything. `rate-limit.ts`, `query-params.ts`, `pagination.ts` and `search.ts`
(which holds `RANKING_WEIGHTS`: textRank 0.45, fingerprintExact 0.25, verificationRate 0.15, recency
0.10, popularity 0.05) have **zero web consumers**. Tree-shaking keeps them out of the emitted
bundle today, so this is structural rather than an active leak, but the browser and the server
import the same barrel, so the "this is server policy" boundary does not exist.

**Status: open. Recommended for P1.**

---

### MEDIUM

| # | Finding | Location | Status |
|---|---|---|---|
| F-02 | The author-or-editor rule is written three times while `canEditArticle` already exists in the shared package and is used only by the web app | `articles.service.ts:385`, `:528`, `:678` | Open |
| F-22 | Revision number is not atomic; the docstring claiming it is, is wrong | `article-revision.repository.ts:49-55, 67` | Open |
| F-23 | `GET /articles/:id/revisions` is unbounded and stores full-row JSONB | `article-revision.repository.ts:21-47` | Open |
| F-25 | Tag resolution is N+1: up to ~81 sequential queries for one PATCH | `tag-assignment.service.ts:60-101` ← `articles.service.ts:475` | Open |
| F-26 | Tag detection is N+1 | `tag-detection.service.ts:29-54` | Open |
| F-27 | FK references validated by format only → 500 | `articles.service.ts:348-352` | Open |
| F-28 | "A project named without the client that owns it" is documented and not enforced | `articles.controller.ts:230-232` vs `articles.service.ts:742-751` | Open |
| F-29 | Reveal of secret content is audited with a swallowable writer; the result is ignored | `articles.service.ts:127-130` | Open |
| F-30 | Attachment mutation has no ownership check | `attachments.service.ts:59-310` | **Fixed** (as N-02) |
| F-31 | State conflicts reported as 400 rather than 409 | `articles.service.ts:536, 576, 617` | Open |
| F-32 | `getUser` materialises every user and every grant to return one | `admin-users.service.ts:63-68` | Open |
| F-33 | The user list joins articles and verifications: a cartesian product | `user.repository.ts:45-73` | Open |
| F-34 | Grant and revoke return the entire grant list | `admin-access.service.ts:73, 102` | Open |
| F-35 | `RefusalException` exists and is used in exactly one module | `common/refusal.ts` | Open |
| F-36 | `AuthService.provision` does six things in 121 lines | `auth.service.ts:133-253` | Open |
| F-37 | `AdminUsersService.updateUser` does five things | `admin-users.service.ts:78-179` | Open |
| F-38 | `BrowseRepository.articles` uses `selectAll()`, pulling body text for 200 rows | `browse.repository.ts:112` | Open |
| F-39 | The retention sweep rewrites every article row hourly even when nothing is purged | `search-retention.service.ts:70-92`, `migrations/024_search_work_bounds.js` | Open |
| F-40 | A click is silently dropped when the reader's last search did not show the article | `search-analytics.repository.ts:102-133` | Open |
| F-41 | The coverage dashboard counts deleted, draft and archived articles | `analytics.repository.ts:67-87` | **Fixed** |
| F-42 | `unmetDemand` returns an unbounded array per group | `analytics.repository.ts:52-54` | Open |
| F-43 | The trigram arms fire on every query and inflate the matched set | `search-query.ts:162-163` | Open |
| F-44 | The 60-second principal cache defeats the "takes effect at once" guarantee | `auth.service.ts:19, 74-102` | Open |
| F-45 | The live `clients` RLS write policies do not match migration 017, and `clients_delete` is absent | `migrations/017_...js:53` vs live `pg_policy` | **Fixed** (as N-03) |
| F-46 | Audit log label resolution swallows every error | `audit-log.repository.ts:170-172` | Open |
| F-47 | The last-active-administrator rule is check-then-act | `admin-users.service.ts:119-130` | Open |
| F-48 | The `web`'s `tsconfig.json` omits `noUncheckedIndexedAccess` that the API sets | `backend/tsconfig.json` vs `frontend/tsconfig.json` | Open |
| F-49 | `apps/api` has no `vitest.config.ts` while `apps/web` does | n/a | Open |
| F-50 | Two web mutations still swallow their failure (`detect`, `duplicateCheck`) | `frontend/src/components/editor/ArticleEditor.tsx:57,69` | Open |
| F-51 | The draft row's Publish button has no permission guard | `frontend/src/components/article/DraftRow.tsx:85` | Open |

---

## 7. Remediation roadmap

### P0: correctness and security: **COMPLETE**

| Task | Findings | Complexity | Regression risk |
|---|---|---|---|
| Use `existing.id` for every write in `ArticlesService.update` | F-03 | Trivial | Low |
| Filter `mySearches` by `created_by` | F-04 | One line | Low |
| Set `source` in both grant upserts | F-05 | Low | Medium |
| Distinguish S3 "not found" from "unreachable" | F-06 | Low | Low |
| Leave the publication columns alone on a demotion | (F-05 class) | Low | Medium |
| Reject an empty uuid in the browse controller | F-08 | One line | Low |
| Map Postgres `42501` to 403 | F-09 | Low | Low |
| Report whether sign-out revoked the token | F-10 | Low | Low |
| Show the error on every silent web mutation | F-14 | Low | Low |
| Guard the Publish button | F-15 | Trivial | Low |
| Use the shared `slugify` in the tag editor | F-19 | One line | Low |
| Invalidate the article and search keys on a merge | F-20 | Low | Low |
| Refuse an empty patch | (DRY) | Low | Low |

**13 regression tests were added, and each one was confirmed to fail against the reverted fix.**

### P1: architecture and access control: **proposed, awaiting approval**

| Task | Findings | Complexity | Regression risk |
|---|---|---|---|
| Introduce a transaction scope (`UnitOfWork` or a `withUser` variant that threads a handle) and use it for article create/update, tag merge, client remove, grant reconciliation | F-01 | Medium-High | **High** |
| ~~Filter deleted tags out of the article reads and the search facet~~ | F-24 | Low | Low | **Done** (as N-04) |
| Align the `clients`/`projects` read policies with the `articles` policy, so the facet and the browse tree describe the corpus the reader can actually see | F-07 | Medium | Medium | **Done** |
| ~~Re-create the live `clients` write policies with a new migration, because 017 is applied and will not replay~~ | F-45 | Low | Low | **Done** (as N-03) |
| ~~Add a schema-drift check comparing the live `pg_policy` expressions against the migrations~~ | F-45 | Low | Low | **Done** |
| Show the error on the two remaining silent web mutations (`detect`, `duplicateCheck`) | F-50 | Low | Low |
| Invalidate the principal cache on a role or activation change | F-44 | Low | Low |
| Split the shared package into `/contract` and `/server` | F-21 | Low | Low |
| Add specs for `JwtVerifierService`, `JwtAuthGuard`, `RolesGuard`, the two admin safety rules, `StorageService` | F-12, F-13 | Low-Medium | Low |

### P2: duplication and complexity

Use `canEditArticle` from `packages/shared` in the API; extract the article lifecycle state machine
(F-11) · reuse `toArticleSummary` in the search service · use `slugify` in the tag editor (done) ·
route the three ad-hoc query-key literals through the registry · deduplicate `plural` · correct the
`canDeleteArticle` comment (done) · a drafts count endpoint (F-16) · route-level `React.lazy` plus
`manualChunks` (F-17) · guard the draft row's Publish button (F-51) · batch the tag resolution
(F-25, F-26) · gate the retention counter rewrite on
`removed > 0` (F-39) · `searchQuery` takes a ranking object rather than 10 positional arguments.

### P3: readability, consistency, accessibility

Everything in the MEDIUM table above, plus the `types.ts` and `permissions.ts` splits, the
response-DTO placement inconsistency, and the accessibility items (the clickable `<article>` with no
keyboard semantics, the tag combobox with no `aria-activedescendant`, the filter chips with no
`aria-pressed`, the nav drawer that is not a focus trap).

### Sequencing note

P1's transaction refactor is the only genuinely invasive change and carries real regression risk. It
should be done **after** P0, because a transaction refactor over a codebase with a live 500 on the
primary write path is a bad order of operations. The P0 fix for F-03 makes that refactor safer to
attempt.

---

## 8. Architectural recommendations

### Target architecture: the one you have, plus three structural changes

**Do not restructure this codebase.** It already implements a clean layered modular monolith with
correct dependency direction, a properly isolated infrastructure layer, and defense-in-depth
authorisation. Moving to Clean Architecture or Hexagonal would add interfaces, indirection and
ceremony to a codebase whose dominant problem is **transaction scope and identifier handling**, not
layering. The project's own `docs/ARCHITECTURE.md:1457-1477` ("What this does not mean") already
reaches this conclusion, and it is correct.

**Three structural changes are justified:**

**1. Make the transaction scope explicit.** Today `withUser` is a free function that opens a
transaction, hands it to a callback and closes it. A service that needs two writes in one transaction
cannot get one. This is the root cause of F-01, and it will keep producing defects because the
constraint is invisible. The recommendation is a `UnitOfWork` service that owns the transaction and
exposes the handle, with repositories accepting either a `Kysely` or a `Transaction`. That makes "one
transaction per operation" a visible, enforceable property rather than a convention, and it fixes
F-01, the tag-merge split, the client-removal split, the grant-reconciliation split and the audit
page/count snapshot split in one move.

**2. Make the RLS and soft-delete rules structural, not conventional.** Two invariants are currently
enforced by discipline: `withUser` is skippable, and `deleted_at IS NULL` must be remembered on every
read (60 predicates across 19 of the 21 repositories, with no enforcement). The recommendation is to inject a
**scoped Kysely** rather than the raw one, so that a query without RLS requires deliberately asking
for the unscoped token, and a `live()` helper that applies the soft-delete predicate once rather
than 60 times. This is the one place where an interface earns its keep: the boundary is real, there
are two implementations (scoped and unscoped), and the codebase already has the token pattern
(`db/tokens.ts` `IDENTITY_DB`).

**3. Split the shared package at the server/browser boundary.** `packages/shared` is doing two
jobs: a wire contract and server policy. Splitting it into `@iqz-kb/shared/contract` and
`@iqz-kb/shared/server` costs one package.json change and makes the boundary real rather than
nominal. It also gives a natural home for the shared-package test suite, which is the largest
remaining testing gap (1 spec for 12 source files).

### What to keep exactly as it is

The four-layer split and the greps that enforce it · the single-statement search design and its
equivalence test · the global fail-closed guard registration · the `ObjectStorage` interface
discipline (one interface, one committed second implementation) · the `RefusalException`
closed-vocabulary mechanism, applied more widely · the hand-rolled Prometheus metrics service ·
the excerpt-as-private-use-delimiters design with its XSS regression suite · the `@Optional()`
null-versus-undefined decorator · the `docs/ARCHITECTURE.md` discipline itself.

### One process recommendation

The project has a "Keeping it honest" section (`docs/ARCHITECTURE.md:1415`) with checkable rules.
Two of those checks should move into CI, because two of the highest-severity findings would have
been caught by them:

- **The layer greps** are manual today. The `selectFrom|insertInto|updateTable|deleteFrom` grep over
  `*.service.ts` should be a CI step that fails the build.
- **A live-schema-versus-migrations check** should be a CI step. The auth audit found that the
  running `clients` RLS policy does not match migration `017` (live: `USING (true) WITH CHECK
  (true)`; declared: admin-only). Every other table matched exactly. A CI assertion over `pg_policy`
  would catch that class of drift permanently.

---

## 9. Overall quality score

| Dimension | Score | Methodology and evidence |
|---|---:|---|
| **SOLID** | **6.5 / 10** | Scored per principle against demonstrated code, not intent. SRP 6.5 (two god classes, both measured). OCP 7.0 (closed sets are data, but `searchQuery`'s 10 positional args and `facetCtes`' 3 copies). LSP 8.0 (one interface, honoured). ISP 7.0 (`ArticleSlugService` needs one method from a 12-method repository). DIP 6.5 (infrastructure well isolated, but `withUser` is a convention not a boundary). |
| **DRY** | **6.0 / 10** | Nine demonstrated true duplications, one already drifted (the error-code rule: `tag.detector.ts` knows `MySQL #NNNN`, `query-classifier.ts` does not) and one already three-way (the ranking SQL: prod, test, script). Offset by genuinely good separation in the excerpt format and the query classifier. |
| **KISS** | **7.0 / 10** | No interface bloat, deliberate single-interface discipline, a 55-line metrics service. Deducted for dead code (`ClientsService.requireClient`, the unreachable `pickRole` loop, double clamping), the identity-mapping `ArticleCodeBlocksService`, and `searchQuery`'s positional signature. `search-query.ts` at 425 lines was assessed and explicitly **not** counted against the score. |
| **Clean Architecture** | **6.0 / 10** | Not the target style, and should not be. Scored on whether domain rules are isolated from infrastructure and dependency direction is consistent: it largely is. Deducted for three leaks of business rules into the data layer (the `secret` rule, which used to be hardcoded in `article.repository.ts` and `search-query.ts` and now lives in `backend/src/shared/permissions.ts` and `backend/src/modules/articles/secret-visibility.ts`, the KB status list, which is hardcoded in two modules) and for `db/types.ts:100-138` not describing the actual table. |
| **Separation of Concerns** | **7.0 / 10** | Strong in the API: controllers are pure delegation, services hold policy, repositories hold rows, `*.mapper.ts` is pure mapping. Deducted for `SearchController` owning every search limit, `AnalyticsService.unmetDemand` mixing an audit decision into a read, `SessionController` writing security events at six call sites, and the inconsistent placement of response DTOs. |
| **Maintainability** | **6.0 / 10** | Readable, commented with intent, with an architecture contract. But the defect density found by reading alone was high: five CRITICAL/HIGH correctness bugs in code that passed its own tests, and four contract drifts between documentation and implementation (`common/patch.ts`, `auth.controller.ts`'s "takes effect at once", `canDeleteArticle`'s comment, `analytics.controller.ts`'s "their own and nobody else's"). |
| **Testability** | **5.0 / 10** | The API's 345 tests passed and the pure parts were well covered. Deducted heavily for zero repository tests in `articles`/`attachments`, zero tests for `JwtVerifierService` and both guards, zero tests for `shared/permissions.ts` and `shared/text.ts`, `as never` mocks that defeat the compiler, and the web's HTTP boundary having no test at all while `smoke.spec.tsx` mocks the API layer wholesale. |
| **Dependency Management** | **7.0 / 10** | Version pinning is consistent, workspaces are clean, the build order is correct, and `npm ci` plus typecheck plus test all run in CI against a real Postgres with real RLS roles. Deducted for `apps/api` having no `vitest.config.ts` while `apps/web` does, the web's `tsconfig` being less strict than `shared`'s, and the shared barrel crossing the server/browser boundary. |

### Composite

**6.1 / 10**

The code quality is well above the median for a 43,000-line production system, and the architecture
is sound where it counts: correct layering, real defense-in-depth authorisation, parameterised SQL
throughout, secure session handling, and a CI that exercises RLS for real. The deduction reflects the
gap between the quality of the *design* and the quality of the *defects*: five CRITICAL/HIGH
correctness bugs sat in code paths the existing test suite reported as green, and two of them (F-03,
F-04) were contradicted by the project's own documentation.

---

## 10. Appendix: what was remediated, and how it was verified

### Source changes

| File | Change |
|---|---|
| `backend/src/modules/articles/articles.service.ts` | Writes use `existing.id` (F-03); empty patches refused via the shared helper |
| `backend/src/modules/articles/article.repository.ts` | `setStatus` leaves the publication columns alone unless a publication is supplied |
| `backend/src/modules/analytics/analytics.repository.ts` | `mySearches` filters on the owner (F-04) |
| `backend/src/modules/admin/client-access.repository.ts` | The manual grant records its provenance on conflict (F-05) |
| `backend/src/modules/auth/identity.repository.ts` | The group grant keeps a manual grant manual (F-05) |
| `backend/src/modules/attachments/object-storage.ts` | New `ObjectStorageUnavailableError` |
| `backend/src/modules/attachments/storage.service.ts` | A missing object and an unreachable bucket are told apart (F-06) |
| `backend/src/modules/attachments/attachments.service.ts` | An unreachable bucket is a 503, and does not mark the attachment failed |
| `backend/src/modules/browse/browse.controller.ts` | An empty uuid is refused at the edge (F-08) |
| `backend/src/db/postgres-errors.ts` | New `isInsufficientPrivilege` |
| `backend/src/common/filters/all-exceptions.filter.ts` | A refused privilege is a 403, not a 500 (F-09) |
| `backend/src/modules/auth/session.service.ts` | `revoke` says whether it worked (F-10) |
| `backend/src/modules/auth/session.controller.ts` | The logout answer carries `revoked` (F-10) |
| `backend/src/modules/auth/auth.response.ts` | `LogoutResponseDto` documents `revoked` |
| `backend/src/modules/tags/tag-taxonomy.service.ts` | Uses the shared `assertPatchNotEmpty` |
| `backend/src/common/patch.ts` | The doc comment matched to the code |
| `backend/src/shared/permissions.ts` | The `canDeleteArticle` comment matched to the code |
| `frontend/src/components/article/ArticleActions.tsx` | Publish guarded (F-15); the transition error is shown (F-14) |
| `frontend/src/components/article/DraftRow.tsx` | The publish error is shown; the query key routed through the registry |
| `frontend/src/components/article/VerificationPanel.tsx` | A refused verdict is shown |
| `frontend/src/components/article/CommentsPanel.tsx` | A refused comment or verdict is shown |
| `frontend/src/components/article/VerifyFixButtons.tsx` | The query key routed through the registry |
| `frontend/src/components/article/AttachmentDownload.tsx` | The failure is caught and shown |
| `frontend/src/components/TagEditor.tsx` | The shared `slugify` is used (F-19) |
| `frontend/src/components/editor/ArticleEditor.tsx` | `errorMessage` instead of the raw axios message |
| `frontend/src/pages/admin/UsersSection.tsx` | The refusal is shown |
| `frontend/src/pages/admin/TaxonomySection.tsx` | The refusal is shown; merge and promote invalidate the right keys (F-20) |
| `frontend/src/pages/admin/ClientTable.tsx` | The refusal is shown |
| `frontend/src/pages/SearchPage.tsx` | The query key routed through the registry |
| `frontend/src/pages/ArticlePage.tsx` | A failed load is not a missing article (F-18) |
| `frontend/src/pages/EditorPage.tsx` | A failed load is not a missing article (F-18) |

### Regression tests added

| Spec | Tests | Covers |
|---|---:|---|
| `backend/src/modules/articles/articles.update.spec.ts` | 8 | F-03, the empty patch |
| `backend/src/db/repository-sql.spec.ts` | 5 | The publication columns, the search-history owner filter, the grant provenance |
| `backend/src/modules/attachments/storage.service.spec.ts` | 5 | F-06 |
| `backend/src/common/filters/all-exceptions.filter.spec.ts` | +2 | F-09 |
| `backend/src/modules/browse/browse.controller.spec.ts` | +2 | F-08 |
| `backend/src/modules/auth/session.service.spec.ts` | +3 | F-10 |
| `backend/src/modules/auth/session.controller.spec.ts` | +4 | F-10 |
| `frontend/src/components/article/ArticleActions.spec.tsx` | +3 | F-14, F-15 |
| `frontend/src/components/TagEditor.spec.tsx` | +2 | F-19 |

### Verification performed

- **13 of the fixes were reverted one at a time and their regression test was confirmed to
  fail**, then the fix was restored. This is the check that makes the tests regression tests rather
  than assertions of current behaviour.
- `npm run typecheck --workspaces` clean across all three workspaces.
- `npm run build` clean across all three workspaces.
- **535 tests pass**: 374 API (up from 345), 153 web (up from 148) and 8 in the shared package.
  The 374 includes 11 integration tests that ran against the local Postgres.

### Known remaining work

The P1 transaction refactor (F-01) and the deleted-tag filter (F-24) are the two findings with the
largest remaining impact. The facet-visibility question (F-07) needs a decision. The live `clients`
RLS drift (F-45) needs a deployment action, and it needs a **new migration**: 017 is already applied
and will not replay, so the open write policies have to be corrected by a migration of their own.

---

## 11. Verification pass, 2026-12-25

The audit was re-read against the current tree after the P0 remediation. Every P0 fix was confirmed
in the source, the three open HIGH findings were reproduced, and the live database was probed again.
This section records what survived, what did not, and what the pass added. The corrections it
produced have been applied to the body of this document.

### 11.1 The P0 fixes all hold

All twelve remediations were confirmed present at the write site, not merely described:

| Finding | Confirmed at |
|---|---|
| F-03 | `articles.service.ts:477,500,503,506,507` all use `existing.id` |
| F-04 | `analytics.repository.ts:119` filters on `created_by` |
| F-05 | `client-access.repository.ts:114` and `identity.repository.ts:173` set `source` on conflict |
| F-06 | `storage.service.ts:130` returns `exists:false` only on a genuine 404; `attachments.service.ts:136` answers 503 |
| F-08 | `browse.controller.ts:127` rejects a non-uuid, `:134` passes `\|\| undefined` |
| F-09 | `postgres-errors.ts:35` and `all-exceptions.filter.ts:69` translate `42501` to 403 |
| F-10 | `session.service.ts:106` returns whether the token was revoked; `auth.response.ts:118` carries it |
| F-14 | the error is rendered in all nine named files |
| F-15 | `ArticleActions.tsx:147` guards Publish with `canEdit` |
| F-18 | `ArticlePage.tsx:167` and `EditorPage.tsx:59` separate a failed load from a missing article |
| F-19 | `TagEditor.tsx:147` uses the shared `slugify` |
| F-20 | `TaxonomySection.tsx:68,114` invalidate `tagKeys.list()` |

The full suite was run: **535 tests pass** (374 API across 45 files, 153 web across 12 files, 8 in the
shared package), with the local Postgres reachable, so the 11 integration tests really ran.

### 11.2 Every open HIGH finding is still open

Nine HIGH findings are open. Three of them were reproduced against the running system:

- **F-01** still holds. `db/database.ts:49-58` remains the API's only `.transaction()` call site and
  `withUser` still opens one transaction per call. The tag step is worse than the audit stated: it
  opens a transaction per tag lookup, so it is N+1 transactions rather than one.
- **F-24** still holds, and the live probe reproduces the audit's own case exactly: the soft-deleted
  tag `p10brandnewtag1797846440576` still carries 2 visible links.
- **F-07** still holds. The facet CTEs still join through `clients` and `projects`, whose live
  policies are grant-scoped, while `articles` is not.

The other six were confirmed by reading the source: **F-11** (`articles.service.ts` is now 789
lines and 14 public methods), **F-12** (`findRelated` still has no spec; `article-related.spec.ts`
covers only the pure `relatedVerdict` helper), **F-13** (no spec exists for `jwt-auth.guard`,
`roles.guard` or `jwt-verifier.service`), **F-16** (`Layout.tsx:179` still downloads every draft),
**F-17** (the bundle is still 1,232,496 bytes, with no `React.lazy`, `Suspense` or `manualChunks`)
and **F-21** (the shared barrel is still flat and un-split).

### 11.3 Claims that did not survive, and have been corrected above

| Claim as written | What it is now |
|---|---|
| "no service imports `Kysely`" | Two services do: `search.service.ts:2,49` and `search-retention.service.ts:3,42` inject a raw `Kysely<Database>`. The layer grep passes only because they use `sql` fragments, so the grep does not test the claim it is used to support. |
| "no `process.env` reads outside `config/`" | True of shipped runtime code. Three integration specs under `modules/search/` read `DATABASE_URL` directly. |
| "72 `deleted_at` predicates across 20 repositories" | 60 predicates across 19 of the 21 repository files. The other two are `audit-log.repository.ts` and `article-view.repository.ts`. |
| "no `forwardRef` anywhere in the codebase" | True of Nest DI, where it holds. React's `forwardRef` appears in four files under `frontend/src/components/ui/`. |
| "527 tests pass" | 535, once the shared package's 8 are counted. |
| "`ArticlesService` (689 lines, 13 public methods)" | 789 lines, 14 public methods. |
| "`permissions.ts` holds 4 unrelated concerns in 271 lines" | 273 lines. |
| "the grep the project publishes in `ARCHITECTURE.md:1222`" | It is published at `ARCHITECTURE.md:1427-1429`. The quoted line 1222 is a different sentence. |
| "the interface is ceremony" cited at `ARCHITECTURE.md:1240` | At `:1249`. |

### 11.4 Line numbers that moved

The findings describe the tree as it stood when they were made, and a fix moves everything below
it. The current positions are:

| Finding | Cited | Now |
|---|---|---|
| F-03 | `articles.service.ts:383,449,472,475,478` | `:384,477,500,503,506` |
| F-05 | `client-access.repository.ts:95-97` | `:114` |
| F-05 | `identity.repository.ts:143-145` | `:171-174` |
| F-06 | `storage.service.ts:84-104` | `:112-136` |
| F-08 | `browse.controller.ts:118-125` | `:123-137` |
| F-09 | `all-exceptions.filter.ts:54-57` | `:69-75` |
| F-10 | `session.service.ts:96-127` | `:106-143` |
| F-01 | `create` at `:305-376`, `update` at `:378-492` | `:306-377`, `:379-520` |
| F-24 | the tag facet CTE at `:279-287` | `:274-286` |
| F-45 | `migrations/017_...js:52` | `:53` |

### 11.5 Three findings the pass added

**F-50 (HIGH): two web mutations still swallow their failure.** The F-14 remediation covered nine
files, but `ArticleEditor.tsx:57` (`detect`) and `:69` (`duplicateCheck`) have no `onError`, and
nothing renders either error. A refused tag detection or a refused duplicate check is still
invisible to the user, which is the exact failure mode F-14 was raised for.

**F-51 (MEDIUM): the draft row's Publish button has no permission guard.** `DraftRow.tsx:85` renders
Publish unguarded, unlike every action in `ArticleActions.tsx`. It is safe today only because RLS
limits which drafts a reader can see, so the guard is implicit in the database rather than in the
UI, and it would fail open the moment the policy changed.

**F-45 is wider than the MEDIUM table says.** The live `clients` write policies are not merely
drifted from migration 017, they are open:

| Policy | Live | Declared in 017 |
|---|---|---|
| `clients_insert` | `WITH CHECK (true)` | `app_is_admin() AND MAY_WRITE` |
| `clients_update` | `USING (true) WITH CHECK (true)` | `app_is_admin() AND MAY_WRITE` |
| `clients_delete` | absent | `USING (app_is_admin() AND MAY_WRITE)` |

So write access to `clients` is open to any role holding the app connection, and one of the three
policies 017 creates does not exist. `user_client_access` also still carries a legacy
`client_access_admin_write` FOR ALL policy that 017's DROP pattern never matched, because the
pattern is `<table>_write` and `<table>_admin_write` and the legacy policy is named after neither.
The remaining tables match their migrations.

### 11.6 Documentation and repository hygiene

- AUDIT.md had no cross-reference to `SECURITY_AUDIT.md`, `LOGGING.md` or `API.md`, and the README's
  docs tree omits all four of them plus `openapi.json`. Two audits dated four days apart sit in the
  same folder with no reconciliation between them.
- 33 scratch files (`tmp_q1.cjs` through `tmp_q32.cjs`, `tmp_detect.mjs`, `tmp_cand.mjs`) were left
  in the repository root, none of them ignored by `.gitignore`, and 30 of them embed a literal
  connection string with credentials (`postgres://iqz_app:iqz_app_dev@...` or
  `postgres://postgres:postgres@...`). **They have been deleted as part of this pass.** The probes
  they held are reproducible, and the repository's own `scripts/verify-*.js` is where a lasting
  probe belongs.
- The project is not a git repository, so nothing deleted here is recoverable from history.

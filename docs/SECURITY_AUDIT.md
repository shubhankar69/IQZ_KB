# IQZ KB: Repository Security Audit

- **Date:** 2026-12-21
- **Scope:** the whole repository at `c:\AI_Workspace\IQZ_KB`: `backend` (NestJS), `frontend` (React SPA), `infra`, `backend/scripts`, root configuration, dependency lockfiles, and the log files at the repository root.
> **Paths.** The file paths cited below were rewritten when the repository was split into
> `backend/` and `frontend/`, and the shared package became `src/shared` inside each
> app. The findings themselves are unchanged.
- **Method:** static review of every non-test source file; a live `npm audit` against the committed lockfile; two micro-benchmarks of a regular expression on crafted input; no application was started and no dynamic testing was performed.
- **Findings:** 60 (High 8, Medium 18, Low 24, Informational 10). No source code was modified during discovery.

> **A separate logging audit followed, and the findings below are out of date
> in three places.** The logging audit is in [LOGGING.md](LOGGING.md), and it
> changed the code underneath some of these findings. The ones that matter:
>
> - **IQZ-014** (raw search text stored verbatim, no retention) is now fixed.
>   The stored copy is scrubbed of credentials on the way in
>   (`backend/src/common/logging/redact-secrets.ts`), and the search
>   analytics have a retention window, so the "no retention window" and
>   "the rows are permanent" statements no longer hold.
> - **IQZ-024** (superuser scripts with no environment guard, and the
>   performance seed deletes audit rows) is now fixed. Every script refuses
>   to run against a production environment, and the performance seed
>   removes its audit rows through a function that reports how many it
>   took rather than through the superuser bypass.
> - **IQZ-051** (no CI) is now fixed. A workflow builds, typechecks, tests
>   and audits on every push.
>
> The audit log's retention is also now bounded, by
> `AUDIT_RETENTION_DAYS`, where this document says the rows are permanent.

> **A later pass followed this one, and closed four more of these.**
> [FINDINGS_2026-12-29.md](FINDINGS_2026-12-29.md) verified this document and
> the architecture audit against the running system on 2026-12-29. It found
> that this document and the architecture audit were never reconciled, and
> that neither carried these findings forward. Four of them are now fixed:
>
> - **IQZ-008** (the realm grants `developer` to every new user, and the API
>   honours realm roles) is fixed. The fallback is off by default and behind
>   `KEYCLOAK_ALLOW_REALM_ROLES`, and the four roles are client roles on
>   `iqz-kb-web` rather than realm roles, in the realm export and in both
>   setup scripts.
> - **IQZ-009** (a `secret` article's symptom is returned unmasked) is fixed.
>   The symptom is masked alongside the other three body fields, and the
>   symptom is the field the scanner reads.
> - **IQZ-011** (attachment upload, completion, extracted text and deletion
>   have no ownership check) is fixed, in the service and in the write
>   policy. A user with no grant on a client can no longer write to or
>   delete another user's file.
> - **IQZ-018** (tag merge is four separate transactions) is still open. It
>   is five, and it is part of the transaction refactor that
>   [AUDIT.md](AUDIT.md) F-01 recommends as its own change.
>
> **IQZ-021** (a token's type is not validated) is still open, and so are the
> rest of the findings below that no later document has mentioned.

---

## 1. Executive summary

The application layer is built with more care than most codebases of this size. Authentication is fail-closed: a global JWT guard covers every route, the principal's role is read from the database on every request rather than trusted from the token, and a deactivated or deleted user is refused immediately. SQL is parameterised everywhere, and no injection was found in roughly 25,000 lines. Row Level Security is a real backstop with a correct three-role separation (`iqz_app`, `iqz_identity`, migration owner). The audit log is structurally append-only. PKCE S256 and OAuth `state` are implemented correctly. The markdown pipeline is XSS-safe. Most of what follows is therefore about what the code does not do, not about it doing the wrong thing.

Three themes dominate.

**1. Availability is the weakest property.** Any authenticated account, including a read-only `viewer`, can stall the API. A quadratic regular expression on an ungated tag-detection endpoint consumes 8.8 seconds of synchronous CPU per request (measured), which blocks the Node event loop for the whole service. A separate search path re-evaluates an unindexed correlated scan four or five times per request; that one has since been fixed (IQZ-002, a search went from 721 ms to 106 ms on the development database), but the two findings above and below it are open. Every route is now rate limited (IQZ-020), per user and per route, so the rate at which the server is worked is no longer the caller's to choose.

**2. The `secret` handling label leaks around its own controls.** A `secret` article's symptom text is returned unmasked to every reader and rendered in the UI under the "restricted" notice. Comments and verification notes are never scanned or masked, so a credential pasted into a comment on a `secret` article is shown in full to everyone, with no audit entry and no way to delete it. Any `developer` can delete or add attachments on anyone's article. Raw search text is stored verbatim, never scanned, and displayed to administrators.

**3. The local stack is a development stack, and it is the only configuration in the repository.** Every service uses a default password and publishes its port on all interfaces. Keycloak runs in dev mode over HTTP with brute-force protection off, no password policy and no second factor. Seeded users, including an `admin`, have passwords printed in the README. The realm grants `developer` to every new user, in a realm that is shared with another application, and the API honours realm roles as a fallback. `docs/ARCHITECTURE.md` describes a hardened GCP deployment, but none of that configuration exists here, so operators have nothing else to copy.

No Critical finding was confirmed on an application code path. The infrastructure findings are rated High with a stated condition (reachability beyond one developer's loopback interface) under which they become Critical.

### Severity distribution

| Severity | Count | IDs |
|---|---|---|
| Critical | 0 | |
| High | 8 | IQZ-001 to IQZ-008 |
| Medium | 18 | IQZ-009 to IQZ-026 |
| Low | 24 | IQZ-027 to IQZ-050 |
| Informational | 10 | IQZ-051 to IQZ-060 |

### Most affected modules

| Module | High | Medium | Low | Notes |
|---|---|---|---|---|
| `infra/docker` and `infra/setup` (Keycloak realm, compose, Postgres init) | 5 | 3 | 2 | Default credentials, realm hardening, TLS, role model |
| `backend/src/modules/search` and `analytics` | 1 | 3 | 4 | Resource exhaustion, query retention |
| `backend/src/modules/articles` and `attachments` | 1 | 3 | 1 | Masking bypass, ownership, client-driven scanning |
| `backend/src/modules/auth` | 0 | 1 | 2 | Token type check, role fallback, cache |
| `backend/src/modules/tags` and `feedback` | 0 | 3 | 6 | Unbounded work, non-atomic merge, scanner bypass |
| `apps/web` | 0 | 2 | 6 | Token storage, CSP, framing, third-party assets |
| `backend/scripts` | 0 | 2 | 1 | Superuser scripts, client mutation |

---

## 2. Scope, method and limitations

### What was done

- Every non-test source file under `backend/src` and `frontend/src` was read in full, by the lead auditor or by one of four scoped reviewers, each of whose key claims the lead re-verified against the source before inclusion.
- Every migration under `backend/src/db/migrations` was read, with particular attention to the Row Level Security policies, grants and helper functions.
- `infra/docker/keycloak/realm-export.json`, `docker-compose.yml`, the Postgres init and bootstrap SQL, and the setup scripts were read in full.
- `npm audit` was run live against `package-lock.json`. Its results are in IQZ-051.
- The exception-name regular expression was benchmarked on crafted input. The measurements are in IQZ-001.
- The four log files at the repository root were searched for tokens, credentials, cookies, connection strings and personal data.

### Limitations

- **No dynamic testing.** The application was not started. Findings that depend on a query plan (IQZ-002) or on hosting configuration (IQZ-013, IQZ-038) are marked Potential and state the assumption.
- **The working copy is not a git repository.** There is no `.git` directory, so what was ever committed cannot be verified. Statements about tracked files are inferences from `.gitignore`.
- **No production deployment configuration exists.** There is no Dockerfile, no reverse-proxy or CDN configuration, no CI workflow and no Terraform. The security headers of the deployed SPA could not be assessed.
- **Regex and query-plan severity** was estimated from micro-benchmarks and code reading, not from load testing against a populated database.

---

## 3. Audit progress tracker

| Area | Status | Reviewed by | Result |
|---|---|---|---|
| API bootstrap: helmet, CORS, global pipes, body limits, Swagger | Complete | Lead | Sound; see IQZ-048 |
| Config and environment handling | Complete | Lead | Sound; secrets handled in IQZ-007 |
| Auth: JWT verification, principal resolution, guards | Complete | Lead | IQZ-008, IQZ-021, IQZ-041 |
| Articles: controller, service, DTO, mapper, repository, revisions, code blocks, views | Complete | Lead | IQZ-001, IQZ-009 |
| Attachments and object storage | Complete | Lead | IQZ-011, IQZ-019, IQZ-033 |
| Admin: users, client access, audit log | Complete | Lead | Sound |
| DB layer: `withUser`, RLS policies, grants, audit service | Complete | Lead | Sound; IQZ-053, IQZ-054, IQZ-057 |
| Shared package: permissions, pagination, query params, text | Complete | Lead and reviewer | IQZ-039 |
| Search | Complete | Reviewer, verified by lead | IQZ-002, IQZ-014, IQZ-015, IQZ-028, IQZ-039, IQZ-040, IQZ-049 |
| Browse | Complete | Reviewer, verified by lead | IQZ-027 |
| Analytics | Complete | Reviewer, verified by lead | IQZ-014, IQZ-015 |
| Feedback: comments, verifications, bookmarks, clicks | Complete | Reviewer, verified by lead | IQZ-010, IQZ-016, IQZ-030 |
| Tags: taxonomy, detection, aliases, similarity | Complete | Reviewer, verified by lead | IQZ-017, IQZ-018, IQZ-029, IQZ-031, IQZ-032, IQZ-042 |
| Clients and projects | Complete | Reviewer | Sound |
| Web SPA: auth, PKCE, token storage, markdown, pages | Complete | Reviewer, verified by lead | IQZ-012, IQZ-013, IQZ-034 to IQZ-038, IQZ-043, IQZ-055, IQZ-056 |
| Infra: compose, Keycloak realm, Postgres init, setup scripts | Complete | Reviewer, verified by lead | IQZ-003 to IQZ-006, IQZ-008, IQZ-022, IQZ-025, IQZ-026, IQZ-044 |
| API scripts (seed, purge, verify) | Complete | Reviewer, verified by lead | IQZ-023, IQZ-024, IQZ-047 |
| Dependencies (`npm audit`, lockfile, install scripts) | Complete | Lead | IQZ-051, IQZ-045, IQZ-046 |
| Log files at repository root | Complete (searched) | Reviewer | No tokens or credentials found |
| Editor agent hooks under `.github/modernize` | Complete | Reviewer | IQZ-050 |
| Production hosting, TLS termination, CI | Not present in repository | | See limitations |

---

## 4. High severity findings

### IQZ-001: Quadratic regular expression blocks the API event loop for any signed-in user

- **Severity:** High
- **CWE:** CWE-1333 (Inefficient Regular Expression Complexity), CWE-400
- **OWASP:** API4:2023 Unrestricted Resource Consumption
- **Confidence:** High (measured)
- **Status:** Confirmed
- **Affected files:**
  - `backend/src/common/error-fingerprint.ts:33-34` (pattern), `:79-83` (applied to the whole text), `:133-141`
  - `backend/src/modules/articles/articles.service.ts:300`, `:439`, `:696`
  - `backend/src/modules/articles/articles.dto.ts:59-62`, `:170-173`
  - `backend/src/modules/tags/tag.detector.ts:14` (the same pattern), `:77-88`
  - `backend/src/modules/tags/tags.dto.ts:10-14`, `backend/src/modules/tags/tags.controller.ts:121-124`

**Vulnerable path.** `POST /api/tags/detect` (no role gate, accepts 100,000 characters) runs `EXCEPTION_NAMES` over the entire body with `String.prototype.matchAll`. `POST /api/articles`, `PATCH /api/articles/:id` and `POST /api/articles/duplicate-check` run `computeFingerprint` over an `errorSignature` of up to 50,000 characters. Both call the same construct:

```ts
/\b((?:[A-Za-z_][\w$]*\.)*(?:[A-Z][\w$]*(?:Exception|Error|Fault))|[A-Z][\w$]*(?:Exception|Error|Fault))\b/
```

**Technical explanation.** The group `(?:[A-Za-z_][\w$]*\.)*` can consume a long dotted prefix and then fail, and the engine retries from every start position. On input that contains no exception name this is quadratic in the input length. Measured on this machine with input `"a."` repeated:

| Input length | Time (single synchronous call) |
|---|---|
| 5,000 | 22 ms |
| 20,000 | 360 ms |
| 50,000 | 2,234 ms |
| 99,000 | 8,788 ms |

Node.js runs application code on one thread, so a single 8.8 second call blocks every other request for the duration. The default Express JSON body limit is 100 KB, so a 99,000-character string passes.

**Preconditions.** Any account that can obtain a token, including `viewer`, for the tag-detection path. The article paths need `developer` or above.

**Attack scenario.** A viewer sends three concurrent `POST /api/tags/detect` requests each containing 99,000 characters of `"a."`. The API is unresponsive for roughly 26 seconds. Repeating the request keeps it down indefinitely. No data is read or changed; the impact is availability.

**Business impact.** Denial of service of the whole knowledge base by the lowest-privileged role. The route is now rate limited (IQZ-020, 20 detections a minute per user), which slows the attack but does not bound the cost of a single request, and there is no alert to detect it.

**Remediation.**
1. Cap the text handed to the regular expression. `extractFragment` already slices to 500 characters; do the same before `extractExceptionClass` and in `detectTags` (for example 8,000 characters, and per line at 1,000).
2. Replace the pattern with a non-backtracking form. A single flattened class with a literal suffix, anchored per line, removes the ambiguity; or tokenise manually.
3. Run the tag detector in a worker thread if large inputs are a product requirement.
4. Add the rate limit from IQZ-020. **Done**: the route is limited to 20 detections a minute per user, and every route is limited.

**Regression tests.** A unit test asserting that `detectTags` and `computeFingerprint` on a 100,000-character adversarial input each complete in under 50 ms; a load test that issues 20 concurrent detect requests and asserts p99 latency under 1 second.

---

### IQZ-002: Search is an unbounded-work amplifier reachable by the lowest-privileged role

- **Severity:** High
- **CWE:** CWE-770 (Allocation of Resources Without Limits or Throttling), CWE-400
- **OWASP:** API4:2023 Unrestricted Resource Consumption
- **Confidence:** High on the code facts; Medium on the runtime query plan (not verified with `EXPLAIN ANALYZE`)
- **Status:** **Fixed** (see "What was done" below). The finding was confirmed against a live database, not only read.
- **Affected files:**
  - `backend/src/modules/search/search-query.ts:108-118` (the match predicate), `:139-153` (correlated lateral), `:176-178`
  - `backend/src/modules/search/search.service.ts:57-58`, `:134-139`, `:199-209`
  - `backend/src/modules/search/search-logger.service.ts:51-54`
  - `backend/src/db/migrations/001_core_schema.js:222-228`
  - `backend/src/db/database.ts:9` (pool of 10)

**Vulnerable path.** `GET /api/search?q=...` runs `runQuery` and `runFacets`. The results query and the three facet queries each build the same `matched` CTE, so one request evaluates the matched set four times, and five times when the page is past the end.

**Technical explanation.** Three effects compound.

1. The predicate is a five-way `OR` whose third arm is `similarity(a.error_signature, p.frag) > floor`. A function call cannot be served by the GIN trigram index, and an `OR` prevents the indexable arms from using their indexes, so the planner is expected to scan `articles` and evaluate the predicate per row.
2. Inside the CTE, a `LEFT JOIN LATERAL` counts rows in `article_impressions` per matched article. The primary key of that table is `(query_id, article_id)`, and no migration creates an index whose leading column is `article_id` (verified by search across all migrations). Each evaluation is therefore expected to be a sequential scan of the table.
3. `article_impressions` grows by up to 20 rows per search, written by any signed-in user, and rows are never deleted (there is no `DELETE` policy on the table).

**Preconditions.** Any account, including `viewer`.

**Attack scenario.** A viewer scripts searches for a common word. Each call inserts one `search_queries` row and up to 20 impression rows. After N searches the table holds about 20N rows, and every later search by any user costs on the order of `|articles| x 20N` row visits, four or five times over. The pool has 10 connections with a 10-second acquisition timeout, so a handful of concurrent searches with a large `page` saturates it and every other API route begins to fail on connection acquisition. The degradation is cumulative: it does not recover when the attacker stops.

**Business impact.** Availability loss for the whole API, growing worse over time, caused by the least-privileged role.

**What was done.** All six remediation items landed, and the finding was reproduced and re-measured against a live database rather than reasoned about.

The search is now one statement (`backend/src/modules/search/search-query.ts`) instead of four. The `matched` set is `MATERIALIZED` and read five times, so the match is evaluated once and the request is one round trip rather than five. The trigram arm uses the `%` operator, which the GIN index can answer, so all four arms of the disjunction become index conditions; the session's `pg_trgm.similarity_threshold` is set to the ranking's own floor so the two forms say the same thing. The popularity counts are read from counters on the article row (`impression_count`, `click_count`), maintained by a `SECURITY DEFINER` trigger in the same pattern as the existing `view_count`, so the search no longer reads the impression table at all. A per-user rate limit of 30 searches a minute was added with a `429` and a `Retry-After` (it is now the throttler's route bucket rather than a limiter of its own, see IQZ-020), the page is capped at 50, and a retention job removes the search analytics after `SEARCH_RETENTION_DAYS` (90 by default).

The counter mattered more than the index did, and for a reason the original analysis did not reach: reading the impression table is subject to the `impressions_select` policy, which asks whether the article is visible, so the count was paid for once per impression row and the number of impression rows is written by whoever searches most. The cost grew with the search history even after the index removed the sequential scan.

Measured on the development database (1,216 articles, 28,188 impression rows), as the application role with Row Level Security applied, median of five:

| | before | after |
|---|---|---|
| one search, as `admin` | 721 ms | 106 ms |
| one search, as `viewer` | 696 ms | 119 ms |

The search no longer reads the impression table, so the figure no longer moves as the search history grows.

**Regression tests.** `backend/src/modules/search/search-query.integration.spec.ts` asserts, against a live database, that the plan does not mention `article_impressions` at all and that the matched set is materialised; `search.service.integration.spec.ts` runs the service end to end; `search-query.spec.ts` asserts the shape of the SQL; `search.controller.spec.ts` asserts the page cap; `common/throttle.spec.ts` asserts the rate limit.

---

### IQZ-003: Every infrastructure service uses a default password and is published on all interfaces

- **Severity:** High (Critical if the host is reachable from any network other than the developer's loopback)
- **CWE:** CWE-798 (Use of Hard-coded Credentials), CWE-668
- **OWASP:** A05:2021 Security Misconfiguration
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `infra/docker/docker-compose.yml:18-23` (Postgres), `:39-53` (Keycloak), `:76-85` (MinIO), `:96-107`; `infra/docker/postgres/init/01-roles.sql:19-20`

**Technical explanation.** Docker's short port syntax `HOST:CONTAINER` binds `0.0.0.0`. The Postgres role is `POSTGRES_USER`, so it is a superuser that bypasses Row Level Security. The MinIO root credentials grant full access to the attachment bucket. The Keycloak bootstrap administrator is `admin` / `admin`.

**Preconditions.** The stack is running and the host is reachable: office LAN, shared Wi-Fi, a VM with a public address, or a compromised sibling container.

**Attack scenario.** An attacker on the same network runs `mc alias set v http://<host>:9000 minioadmin minioadmin` and downloads the entire attachment bucket, or connects to Postgres as the superuser and reads every article regardless of policy, or opens the Keycloak admin console and creates an administrator.

**Business impact.** Complete loss of confidentiality and integrity of all knowledge-base content and attachments, and full control of the identity provider.

**Remediation.** Bind to loopback (`127.0.0.1:5432:5432`) or remove the `ports` mappings and reach the services over the compose network. Supply generated passwords from an untracked file. Create a least-privilege MinIO service account instead of using root. Put the services on separate networks.

**Regression tests.** A compose lint in CI that fails when a published port has no loopback prefix and when a password literal appears in the compose file.

---

### IQZ-004: Seeded realm users, including an administrator, have passwords published in the repository

- **Severity:** High (Critical if the realm is reachable beyond loopback)
- **CWE:** CWE-798, CWE-259
- **OWASP:** A07:2021 Identification and Authentication Failures
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `infra/docker/keycloak/realm-export.json:125-193` (credentials at `:136`, `:153`, `:170`, `:187`); `README.md:120-125`; `infra/setup/README.md:95-98`; `infra/setup/keycloak-setup.mjs:66`, `:74`, `:82`, `:90`; `infra/setup/merge-realm.mjs:171-195`; `backend/scripts/verify-auth.js:35-36`

**Technical explanation.** The realm export seeds four users with non-temporary passwords, one of which holds the `admin` realm role. The same pairs are printed in both READMEs and embedded in the setup and merge scripts. `merge-realm.mjs` injects them into an existing realm that the setup README describes as shared with another project.

**Preconditions.** Keycloak is reachable and the seeded users still exist.

**Attack scenario.** Anyone who has read the README signs in as the seeded administrator. The API provisions that principal with role `admin` (`auth.service.ts:158-171`) and grants every admin route.

**Business impact.** Full administrative access to the knowledge base for anyone who can reach Keycloak and has read the repository.

**Remediation.** Do not ship credentials in the realm export or the setup scripts. Generate passwords at setup time, print them once, and mark them temporary. Remove the password tables from both READMEs. If the realm is shared, do not seed application users into it at all.

**Regression tests.** A CI check that fails when `realm-export.json`, the setup scripts or any README contains a `password` literal for a user.

---

### IQZ-005: The realm has no brute-force protection, no password policy and no second factor

- **Severity:** High
- **CWE:** CWE-307, CWE-521, CWE-308
- **OWASP:** A07:2021
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `infra/docker/keycloak/realm-export.json:11` (`"bruteForceProtected": false`); the file contains no `passwordPolicy` and no `otpPolicy` key (verified by search)

**Technical explanation.** Keycloak defaults apply: no lockout, no delay, no minimum length or complexity, no history, and no second factor. `loginWithEmailAllowed` is true, so the login identifier is an email address, which makes targeted spraying straightforward.

**Preconditions.** The Keycloak login page or token endpoint is reachable.

**Attack scenario.** An attacker scripts the token endpoint or the login form with a list of corporate addresses and common passwords. Nothing throttles or locks. One hit on a `developer` or `admin` account is enough.

**Business impact.** Account takeover of any realm user, including administrators.

**Remediation.** Set `bruteForceProtected: true` with permanent lockout after 5 failures. Add a `passwordPolicy` (length 12 or more, mixed case, digit, special character, history 3, breached-password check). Require OTP for `admin` and `editor` through a conditional authenticator. Set `verifyEmail: true` if the realm ever holds real addresses.

**Regression tests.** An integration test that five wrong passwords lock the account and that the lock is reported to the user.

---

### IQZ-006: Keycloak runs in dev mode over plaintext HTTP, and the realm disables HTTPS for every client in it

- **Severity:** High
- **CWE:** CWE-319, CWE-295
- **OWASP:** A02:2021 Cryptographic Failures
- **Confidence:** High (configuration); Medium (impact depends on where the instance runs)
- **Status:** Confirmed
- **Affected files:** `infra/docker/docker-compose.yml:39` (`start-dev --import-realm`), `:47-48`; `infra/docker/keycloak/realm-export.json:4` (`"sslRequired": "none"`)

**Technical explanation.** `start-dev` disables hostname validation and TLS, exposes the admin console on the same port, and skips production hardening. `sslRequired: none` is a realm-level setting: it applies to every client and user in `dev-realm`, not only to this application. Because the documented workflows import this file into a Keycloak instance shared with another application, the setting weakens that realm too.

**Preconditions.** Traffic crosses a network the attacker can observe, or the export is imported into a shared or internet-facing instance.

**Attack scenario.** On a shared network an attacker captures the authorization code and the token response in cleartext, or the administrator's password grant. In the shared realm, the other application's users also authenticate over HTTP.

**Business impact.** Token and credential theft, session hijacking, and loss of the TLS guarantee for a second application.

**Remediation.** Use `start` with `KC_HOSTNAME=https://...`, a certificate, and a reverse proxy terminating TLS. Set `sslRequired: "external"` in the export. Never import a realm with `sslRequired: none` into a shared instance.

**Regression tests.** A smoke test that an HTTP request to the token endpoint is refused when `sslRequired` is `external`.

---

### IQZ-007: A real personal credential for the Keycloak master administrator is stored in the repository

- **Severity:** High
- **CWE:** CWE-798, CWE-522
- **OWASP:** A07:2021
- **Confidence:** High (the files), Medium (whether any of it was ever committed; the working copy is not a git repository)
- **Status:** Confirmed
- **Affected files:** `.env:28-29`; `.claude/settings.local.json:11`; `.gitignore` (no entry for `.claude/`)

**Technical explanation.** The master-realm administrator of the Keycloak instance is a personal Google account, and its password is stored in plaintext in `.env`. `.env` is listed in `.gitignore`, but `.claude/` is not, and `settings.local.json` hard-codes the same account identifier as an allow-listed shell command. The password is also a plausible reuse candidate for the personal account itself. The value is redacted from this report.

**Preconditions.** Read access to the working copy, a backup, a CI artefact, or a future commit of `.claude/`.

**Attack scenario.** An attacker with read access takes the credential and authenticates to the master realm with `admin-cli` and the password grant, exactly as `infra/setup/keycloak-setup.mjs:129-140` does. As master administrator they can create a user in the application realm, assign it the `admin` role, and mint tokens the API accepts.

**Business impact.** Full compromise of the identity provider and therefore of the knowledge base. Possible compromise of the personal Google account if the password is reused.

**Remediation.** Rotate the password now. Replace the password grant with a dedicated service-account client scoped to `manage-users` in the application realm only. Stop using the master-realm administrator for automation. Move secrets to a secret manager or an untracked file with restrictive permissions. Add `.claude/` to `.gitignore`. Never use a personal account as an infrastructure administrator.

**Regression tests.** A secret scanner (gitleaks or equivalent) in CI over the whole tree, including dotfiles.

---

### IQZ-008: The realm grants `developer` to every new user, and the API honours realm roles in a shared realm

- **Severity:** High
- **CWE:** CWE-269 (Improper Privilege Management)
- **OWASP:** A01:2021 Broken Access Control
- **Confidence:** High (code and configuration); Medium (requires the export to be imported into the shared realm, which `merge-realm.mjs` is designed to do)
- **Status:** Confirmed
- **Affected files:** `infra/docker/keycloak/realm-export.json:35` (`"defaultRoles": ["developer"]`), `:15-33` (application roles defined as realm roles); `infra/setup/merge-realm.mjs:58-61`; `infra/setup/README.md:76`, `:102`; `backend/src/modules/auth/jwt-verifier.service.ts:83-93`; `backend/src/modules/auth/auth.service.ts:158-171`

**Vulnerable path.** `extractRoles` reads `resource_access[clientId].roles`, and when that is empty falls back to `realm_access.roles`. `pickRole` then takes the highest-privilege role present. Because the application roles are defined as realm roles and `developer` is a default realm role, any user of the realm who obtains a token for the `iqz-kb-web` client is provisioned with `developer` on first request.

**Technical explanation.** The design comment in `jwt-verifier.service.ts:74-82` says client roles are used because the realm is shared and a realm role named `admin` would be ambiguous there. The fallback does exactly what the comment says it must not, and the realm export makes every user a `developer` by default. `developer` is not read-only: it can create and publish articles, comment, verify and attach files. The audience check (IQZ-021) still requires a token issued for `iqz-kb-web`, so a user of the other application must sign in through this application's login page, which the SPA exposes to anyone in the realm.

**Preconditions.** The realm export or the merged realm is applied to the shared realm, and a user of the other application can reach the SPA.

**Attack scenario.** A user created for the other application, with no knowledge-base account and no intent to have one, signs in. The API provisions them with role `developer` and they can publish content into the knowledge base.

**Business impact.** Unauthorised write access to the knowledge base by users of a different system, and a role model that does not match the documented one.

**Remediation.** Remove `defaultRoles` from the export and the merge script. Require `resource_access['iqz-kb-web'].roles` and drop the `realm_access` fallback, or make it opt-in through configuration. Do not define application roles as realm roles in a shared realm. Let the API's existing `viewer` default apply to unknown users.

**Regression tests.** An integration test that a token carrying only a realm role and no client role is provisioned as `viewer`; a realm-import test asserting `defaultRoles` is empty.

---

## 5. Medium severity findings

### IQZ-009: A `secret` article's symptom text is returned unmasked and rendered in the UI

- **Severity:** Medium
- **CWE:** CWE-200, CWE-284
- **OWASP:** A01:2021 Broken Access Control
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `backend/src/modules/articles/article.mapper.ts:100-137` (line 113 returns `symptom` unconditionally while lines 115-130 mask the other body fields); `frontend/src/pages/ArticlePage.tsx:250-254`; `frontend/src/components/article/ArticleBody.tsx:20-22`; contradicted by `docs/ARCHITECTURE.md:601`

**Vulnerable path.** `GET /api/articles/:id` (without `reveal`) maps a `secret` row through `toArticle`, which sets `errorSignature`, `rootCause`, `solutionMd` and `codeBlocks` to empty but leaves `symptom` as stored. The SPA shows the restricted notice and then renders the symptom beneath it.

**Technical explanation.** The secret scanner (`article-secret-scan.ts:15-31`) scans the symptom, so a credential pasted there escalates the article to `secret`. The masking then does not hide the field the scanner flagged. Every signed-in user, including `viewer`, sees it with no reveal and no `article.reveal` audit entry.

**Preconditions.** Any signed-in account and the article's id or slug, which Browse exposes (IQZ-027).

**Attack scenario.** An author pastes a stack trace containing a connection-string password into the symptom field. The article is escalated to `secret`, appears masked everywhere, and the password is still shown to every reader who opens it.

**Business impact.** The highest handling label is bypassed for one field, and the audit trail that the classification depends on is never written.

**Remediation.** Mask `symptom` in `toArticle` when `masked` is true, alongside the other body fields. Add a unit test per body field.

**Regression tests.** A mapper test asserting that every body field of a masked `secret` article is empty; an API test that `GET /api/articles/:id` for a `secret` article contains none of the stored body text.

---

### IQZ-010: Comments and verification notes bypass the secret scanner and the body masking, and cannot be deleted

- **Severity:** Medium
- **CWE:** CWE-311, CWE-200
- **OWASP:** A01:2021, A04:2021 Insecure Design
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `backend/src/modules/feedback/comment.service.ts:24-49`, `:51-93`; `backend/src/modules/feedback/comment.repository.ts:69-89`; `backend/src/modules/feedback/verification.service.ts:42-59`; `backend/src/modules/feedback/feedback.controller.ts:47-60`; scanner call sites for comparison: `articles.service.ts:316`, `:398`, `attachments.service.ts:168`, `:203`

**Vulnerable path.** `POST /api/articles/:id/comments` inserts `bodyMd` verbatim; `GET /api/articles/:id/comments` returns it in full. `scanForSecrets` is called from three places in the codebase and none of them is in the feedback module. No endpoint deletes or edits a comment.

**Technical explanation.** The same content that would be scanned, escalated and masked in an article body is stored unclassified and unmasked in a comment on that article. The read has no `@Roles`, so a viewer sees it.

**Preconditions.** A contributor account for the write; any account for the read.

**Attack scenario.** A developer pastes a stack trace containing a JDBC password into a comment on a `secret` article. Every reader of the article sees it without triggering an `article.reveal` audit row, and there is no API path to remove it.

**Business impact.** The `secret` label and its audit trail are bypassable for any content that can be moved into a comment, and the leak is not recoverable through the API.

**Remediation.** Scan `bodyMd` and `note` before insert and flag or refuse matches. Return comments and notes through a mapper that applies the parent article's `masksBody` rule. Add an author-or-curator delete for comments.

**Regression tests.** A test that a comment containing an AWS key pattern is flagged; a test that comments on a masked `secret` article are withheld until a reveal; a test that the author can delete their own comment and a viewer cannot.

---

### IQZ-011: Attachment upload, completion, extracted text and deletion have no ownership check

- **Severity:** Medium
- **CWE:** CWE-862 (Missing Authorization), CWE-639
- **OWASP:** API1:2023 Broken Object Level Authorization
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `backend/src/modules/attachments/attachments.controller.ts:23-66`; `backend/src/modules/attachments/attachments.service.ts:60-105`, `:111-187`, `:196-212`, `:263-269`; `backend/src/db/migrations/017_write_policies_exclude_select.js:85-92`

**Vulnerable path.** Every attachment route is gated only by `@Roles('admin','editor','developer')`. The service checks that the attachment's article is visible, never that the caller owns the article or the file. The RLS write policy on `attachments` requires only `app_can_write()` and that the parent article exists.

**Technical explanation.** Any developer can attach a file to any published article, replace the extracted text of anyone's attachment, and delete anyone's attachment, including the object in the bucket (`storage.service.ts:106-114`). The SPA does not even expose the delete route, so it is reachable only through the API.

**Preconditions.** A `developer` account.

**Attack scenario.** A developer sends `DELETE /api/attachments/<id>` for a file on a colleague's published article. The object is removed from the bucket and the row is soft-deleted. The article now has a broken download link and no attachment history.

**Business impact.** Unauthorised modification and destruction of other people's attachments, with no ownership record.

**Remediation.** Apply the same rule as article edits: the article's author or a curator. Pass the article row into the attachment service and compare `created_by`.

**Regression tests.** A test that a developer who is not the article's author receives 403 on upload, complete, extracted-text and delete.

---

### IQZ-012: Access, refresh and id tokens are persisted in `localStorage`, and refresh tokens are not rotated

- **Severity:** Medium
- **CWE:** CWE-922, CWE-613
- **OWASP:** A07:2021, A02:2021
- **Confidence:** High (configuration); Medium (exploitability, since no XSS was found)
- **Status:** **Fixed** (see "What was done" below)
- **Affected files:** `frontend/src/lib/auth-store.ts:15-21`, `:97-100`; `frontend/src/lib/keycloak.ts:115-161`; `infra/docker/keycloak/realm-export.json:12-14` (lifespans), no `revokeRefreshToken` key

**Technical explanation.** The zustand `persist` middleware has no `partialize`, so the whole state, including all three tokens, is written to `localStorage['iqz-kb-auth']`. The realm sets a 30-minute access token and a 10-hour SSO session, and does not rotate refresh tokens, so a stolen refresh token stays valid for the full session even after the legitimate client refreshes. Logout does not call the revocation endpoint.

**Preconditions.** Script execution in the SPA origin: a future XSS, a compromised dependency, a malicious browser extension, or a shared machine profile.

**Attack scenario.** One line of injected script posts `localStorage.getItem('iqz-kb-auth')` to the attacker. The attacker refreshes for up to 10 hours as the victim, reads `secret` articles through the API, and publishes or deletes as the victim. The victim's own refreshes do not invalidate the stolen token.

**Business impact.** Persistent account takeover with no revocation path short of an administrator disabling the user.

**Remediation.** Keep tokens in memory only, or persist nothing sensitive. If persistence is required, use a backend-for-frontend with an `HttpOnly; Secure; SameSite=Lax` cookie. Set `revokeRefreshToken: true` with `refreshTokenMaxReuse: 0`, reduce `ssoSessionIdleTimeout` to 30 to 60 minutes, and call the revocation endpoint on logout. Add the CSP from IQZ-013.

**What was done.** Every part of the remediation landed, and the behaviour was checked against the running Keycloak and the running application rather than reasoned about.

**The refresh token is in an HttpOnly cookie.** The session routes on the API (`backend/src/modules/auth/session.controller.ts`) are a small backend for frontend. The SPA sends the authorization code and the PKCE verifier, the API exchanges them at Keycloak, and the refresh token goes into a cookie that is `HttpOnly`, `Secure`, `SameSite=Strict` and scoped to `/api/auth`. No script in the origin can read it, and it is not even sent with the application routes, which are authenticated with the bearer token as before.

**Nothing is stored.** The zustand `persist` middleware is gone from `frontend/src/lib/auth-store.ts`, and the store no longer holds a refresh token at all: the only credential in the SPA is the access token, in memory, for the length of the tab. The only thing still in `localStorage` is the theme, and `sessionStorage` holds the OAuth `state`, the PKCE verifier and the page to come back to, none of which is a bearer credential.

**A reload and a second tab need nothing else.** The cookie is the session, so the SPA asks the API for an access token when the app starts (`frontend/src/lib/session-bootstrap.tsx`) and carries on. There is no redirect through Keycloak and no token to share between tabs: the browser sends the cookie on its own. This is what the earlier attempt at this fix got wrong. Holding the refresh token in memory only, and restoring it with a silent `prompt=none` authorization, needed a `BroadcastChannel` to keep the tabs of one browser on one refresh token, because a Keycloak session has exactly one usable refresh token per client: measured against Keycloak 26 with `revokeRefreshToken` on, a second authorization in the same session does not get its own refresh token, and a refresh in one tab invalidates the other tab's. Two tabs would have taken turns killing each other's session. The cookie removes the problem rather than working around it.

**The realm rotates and bounds the session.** `revokeRefreshToken` is on and `refreshTokenMaxReuse` is 0, so every refresh issues a new refresh token and revokes the old one, and a reused token is refused rather than accepted. The API rotates the cookie with it. `ssoSessionIdleTimeout` is 30 minutes. The settings are in `infra/docker/keycloak/realm-export.json` and are applied by `infra/setup/keycloak-setup.mjs` and `infra/setup/merge-realm.mjs`, so the live realm and the exported one agree.

**Signing out revokes.** The API revokes the refresh token at the revocation endpoint, clears the cookie, and answers with the URL that ends the SSO session at Keycloak, so a refresh token that was copied beforehand is worthless. The other tabs of the browser are told over a `BroadcastChannel` (`frontend/src/lib/sign-out-bus.ts`), because an access token that is already in hand stays good until it expires.

**The cookie is scoped, and the session routes check where a request came from.** `SameSite=Strict` keeps the cookie away from a request from another site, and the routes refuse a request whose `Origin` is not the app, which is the lock that still holds if a deployment has to relax `SameSite` to `none` for a cross-site one.

One thing the fix exposed, which was invisible while the tokens were in `localStorage`: a full page load after the sign-in threw the new in-memory session away again, so the app is entered with a router navigation rather than a reload.

**Regression tests.** `frontend/src/lib/auth-store.spec.ts` asserts that `localStorage` holds no token-shaped value after a sign-in and after a sign-out. `frontend/src/lib/session.spec.ts` asserts that a burst of refreshes is one request, that a refusal is an answer rather than an error, and that the exchange sends the code and the verifier. `backend/src/modules/auth/session.controller.spec.ts` asserts that the cookie is `HttpOnly`, `Secure`, `SameSite=Strict` and scoped to `/api/auth`, that the answer carries the access token and not the refresh token, that the cookie is rotated with the refresh token, that a refused refresh does not clear the cookie, and that a request from another site is refused. `backend/src/modules/auth/session.service.spec.ts` asserts the rotation rules against Keycloak's answers. `npm run verify:session` walks the whole path against the running services: the exchange, the cookie's attributes, the access token, the rotation, the refusal of the rotated-out token, and the revocation at sign-out. `npm run verify:refresh` asserts the realm's rotation and revocation directly.

---

### IQZ-013: The SPA is served with no Content-Security-Policy

- **Severity:** Medium
- **CWE:** CWE-693 (Protection Mechanism Failure)
- **OWASP:** A05:2021 Security Misconfiguration
- **Confidence:** High (no policy in the repository); Medium (the deployed headers could not be checked, because no hosting configuration exists)
- **Status:** Confirmed (repository), Potential (runtime)
- **Affected files:** `frontend/index.html:1-26`; `frontend/vite.config.ts:9-63`; `backend/src/main.ts:56-69` (the API's comment defers to a SPA policy that does not exist)

**Technical explanation.** `index.html` has no CSP meta element, the Vite build adds none, and a search of `apps/web` and `infra` finds no CSP header. With no policy, the browser allows inline script and script from any origin, so the markdown pipeline is the only thing standing between an authoring user and script execution, and IQZ-012 makes script execution equal to session theft.

**Preconditions.** An XSS or a compromised third-party asset.

**Attack scenario.** A future change adds `rehype-raw` to `Markdown.tsx`, or the Google Fonts stylesheet (IQZ-036) is compromised. Without a CSP nothing stops the script from reading `localStorage` and exfiltrating.

**Business impact.** No direct impact today; it removes the containment layer for every other finding.

**Remediation.** Serve the SPA with a header (preferred, because a header can set `frame-ancestors`): `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https://<storage-host>; font-src 'self'; connect-src 'self' https://<keycloak-host>; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`. Self-host the fonts so `style-src` can be tightened.

**Regression tests.** An automated check of the deployed HTML response headers in a staging environment.

---

### IQZ-014: Raw search text is stored verbatim, never scanned, and displayed to administrators

- **Severity:** Medium
- **CWE:** CWE-532, CWE-359
- **OWASP:** A09:2021 Security Logging and Monitoring Failures
- **Confidence:** High (mechanism); Medium (whether real queries contain secrets)
- **Status:** Confirmed
- **Affected files:** `backend/src/modules/search/search-logger.service.ts:35-55` (line 46 stores the raw query); `backend/src/modules/analytics/analytics.repository.ts:52-54`; `backend/src/modules/search/search.controller.ts:53-57`; `frontend/src/pages/UnmetDemandPage.tsx:61-63`

**Technical explanation.** The product is built around pasting stack traces into the search box, and the `secret` classification exists because such text holds credentials. The same class of text is written verbatim to `search_queries.raw_query`, up to 5,000 characters, with no scrubbing, and is aggregated into the unmet-demand dashboard that every administrator sees. There is no retention window, and the table has no `DELETE` policy, so the rows are permanent.

**Preconditions.** A user pastes sensitive material into search.

**Attack scenario.** A developer pastes a Spring Boot stack trace that includes a connection string with a password and a customer's address. The search finds nothing. The text is stored. Months later an administrator opens the dashboard, the row appears under "Other phrasings", and the credentials appear on screen and in whatever ticket the gap is copied into.

**Business impact.** Credentials, tokens and personal data persist in a table readable by every administrator, with no retention bound and no audit of who read them, which undercuts the purpose of the `secret` classification.

**Remediation.** Scrub the stored query before insert (URL userinfo, `Authorization:` headers, `password=`, `token=`, `api_key=` pairs, long base64 and hex runs), or run it through `scanForSecrets`. Store only `normalized_query` for aggregation and keep `raw_query` with a short retention window. Tell users that search text is visible to administrators.

**Regression tests.** A test that a query containing a connection-string password is stored redacted; a retention test that rows older than the window are removed.

---

### IQZ-015: The unmet-demand dashboard aggregates an unbounded array of raw queries, and the analytics tables are append-only

- **Severity:** Medium
- **CWE:** CWE-770
- **OWASP:** API4:2023
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `backend/src/modules/analytics/analytics.repository.ts:41-61` (line 52 `array_agg(DISTINCT search_queries.raw_query)`); `backend/src/modules/analytics/analytics.controller.ts:13-16`; `backend/src/modules/search/query-classifier.ts:108-115`; `backend/src/db/migrations/001_core_schema.js:212`

**Technical explanation.** The aggregate has no cap inside it, and the service returns the array as is. The normaliser strips everything outside `[a-z0-9\s]`, so any query made only of punctuation normalises to the empty string, which makes that group trivially fillable: each request contributes a distinct element of up to 5,000 bytes. `search_queries` has only `SELECT` and `INSERT` policies, so `DELETE` and `UPDATE` affect zero rows.

**Preconditions.** Any account for the write; an administrator for the read.

**Attack scenario.** An attacker scripts 2,000 searches whose text is 2,000 random punctuation characters. The next administrator who opens the dashboard causes the database to materialise a 2,000-element array of 2,000-byte strings in one row, about 4 MB, and the API holds the whole result in memory before responding.

**Business impact.** Memory pressure or a very large response against the admin dashboard, and unbounded disk growth from the lowest-privileged role.

**Remediation.** Cap the aggregate (`(array_agg(DISTINCT raw_query))[1:10]`) or select examples with a separate limited lateral. Add a retention job for `search_queries` and `article_impressions`. Cap `raw_query` at the column level.

**Regression tests.** A test that the dashboard response for a group with 2,000 distinct phrasings returns at most 10 examples.

---

### IQZ-016: Comment threads are unbounded and unpaginated

- **Severity:** Medium
- **CWE:** CWE-770
- **OWASP:** API4:2023
- **Confidence:** High (missing bound); Medium (practical severity)
- **Status:** Confirmed
- **Affected files:** `backend/src/modules/feedback/comment.repository.ts:38-48`; `backend/src/modules/feedback/comment.service.ts:24-49`; `backend/src/modules/feedback/feedback.dto.ts:21-24`

**Technical explanation.** `listForArticle` has no limit, offset or cursor. Each comment may be 20,000 characters. There is no cap on comments per article, and the read is not rate limited any more tightly than a route in general. The read then resolves display names for every distinct author in one call, and the read route has no role gate.

**Preconditions.** One contributor account.

**Attack scenario.** A developer scripts comments of 20,000 characters until the thread holds 10,000 comments, about 200 MB. Every later read of that article loads the whole thread into API memory and serialises it into one response, for every reader.

**Business impact.** Memory exhaustion and response amplification on a single article.

**Remediation.** Paginate the thread and cap comments per article per user. The rate limit is in place (IQZ-020), and writing a comment is limited to 20 a minute per user.

**Regression tests.** A test that a thread of 500 comments returns one page; a test that the per-user cap is enforced.

---

### IQZ-017: Tag detection and the near-duplicate worklist are unbounded work with no role gate

- **Severity:** Medium
- **CWE:** CWE-770, CWE-405
- **OWASP:** API4:2023
- **Confidence:** High (missing bounds); Medium (magnitude depends on tag count)
- **Status:** Confirmed
- **Affected files:** `backend/src/modules/tags/tags.controller.ts:47-50`, `:121-124`; `backend/src/modules/tags/tag-detection.service.ts:23-57`; `backend/src/modules/tags/tag.repository.ts:136-154`, `:166-231`; `backend/src/modules/tags/tags.dto.ts:10-14`

**Technical explanation.** `POST /api/tags/detect` accepts 100,000 characters and has no `@Roles`. Each distinct detected candidate costs one `findBySlug` and one `canonicalBySimilarity`, the latter of which sorts `similarity(tags.slug, $1)` over every canonical tag, sequentially. `GET /api/tags/near-duplicates` has no `@Roles`, no limit and no pagination, and runs a lateral that sorts the whole canonical tag set once per free-form tag. The free-form side is contributor-controlled: any unknown slug typed on an article becomes a row.

**Preconditions.** Any account, including `viewer`.

**Attack scenario.** A developer seeds a few thousand free-form tags through article saves. A viewer then calls the worklist endpoint in a loop; each call is a full trigram sort per free-form tag. Or a viewer posts 100 KB of distinct exception names to the detect endpoint, producing thousands of sequential similarity queries in one request.

**Business impact.** CPU and connection-pool exhaustion of the API and the database.

**Remediation.** Require a curator role on the worklist. Add a limit and pagination. Cap the number of detection candidates per request and resolve them in one query rather than one per candidate.

**Regression tests.** A test that a viewer receives 403 on the worklist; a load test of 100 KB detect requests asserting p95 under 500 ms.

---

### IQZ-018: Tag merge is four separate transactions with a check-then-act race

- **Severity:** Medium
- **CWE:** CWE-362 (Race Condition), CWE-841
- **OWASP:** A04:2021 Insecure Design
- **Confidence:** High (non-atomicity); Medium (the interleaving)
- **Status:** Confirmed
- **Affected files:** `backend/src/modules/tags/tag-taxonomy.service.ts:97-175` (the four writes at `:149-174`); `backend/src/modules/tags/article-tag.repository.ts:128-166`; `backend/src/modules/tags/tag-alias.repository.ts:42-58`

**Technical explanation.** Each `await` opens its own transaction through `withUser`, so the merge has no atomic boundary. The preconditions (existence, `is_canonical`) are evaluated before any of them. If the alias insert or the tag removal fails, the article references have already moved. The audit record is written last, so a failure there leaves a completed merge with no record. Two concurrent merges of the same alias into different targets can both pass the checks, leaving articles filed under both targets and two alias rows for one slug.

**Preconditions.** Editor or admin; a transient error, or two concurrent editors.

**Business impact.** Duplicate filing, ambiguous alias resolution, and merges with no audit trail, which mis-filters search results until someone notices.

**Remediation.** Run the whole merge inside one transaction and take `SELECT ... FOR UPDATE` on both tag rows before the checks.

**Regression tests.** A concurrency test that two simultaneous merges of one alias into two targets leave exactly one alias row and one filing per article; a fault-injection test that a failure after the first write leaves the taxonomy unchanged.

---

### IQZ-019: Attachment secret scanning is client-driven and bypassable, and the declared MIME type is never verified

- **Severity:** Medium
- **CWE:** CWE-602, CWE-345
- **OWASP:** A04:2021 Insecure Design
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `backend/src/modules/attachments/attachments.service.ts:157-179`, `:196-212`; `backend/src/modules/attachments/attachments.controller.ts:41-49`; `backend/src/modules/attachments/storage.service.ts:42-58`, `:84-104`; `docs/ARCHITECTURE.md:566` (claims scanning runs on upload)

**Technical explanation.** The browser extracts the text and posts it to `POST /api/attachments/:id/extracted-text`. The server scans only what the client sends. A client that sends nothing leaves `scan_status` as `pending`; a client that sends an empty string gets `clean`. The object bytes are never inspected, the declared MIME type is accepted as a claim and used as the object's content type, and `verifyObject` checks only existence and size. `docs/ARCHITECTURE.md:566` states that the scanner runs on upload.

**Preconditions.** A contributor account.

**Attack scenario.** A developer uploads a log file containing a production password and never posts the extracted text. The attachment is `ready` with `scan_status` `pending` and the article's ordinary classification, so the file is downloadable without a reveal and without an audit entry.

**Business impact.** The control that the classification model relies on for attachments is advisory, and the documentation overstates it.

**Remediation.** Scan the object server-side for textual types (fetch and scan up to a size cap), or state plainly that scanning is client-assisted. Reject an empty extracted text for a textual MIME type. Verify the content type against the object metadata.

**Regression tests.** A test that completing an upload without extracted text leaves the attachment in a state that cannot be downloaded without a reveal; a test that an empty extracted text for `text/plain` is rejected.

---

### IQZ-020: No rate limiting on any API route

- **Severity:** Medium
- **CWE:** CWE-770, CWE-307
- **OWASP:** API4:2023
- **Confidence:** High
- **Status:** **Fixed**
- **Affected files:** `backend/src/common/throttle.ts` (the guard, the tracker and the key); `backend/src/modules/auth/auth.module.ts` (where the guard is registered, and where the order matters); `backend/src/app.module.ts` (where the throttler module is configured); `backend/src/config/configuration.ts` (where the limits are read from the environment); `backend/src/shared/rate-limit.ts` (the names of the limits and the variable that sets each one)

**Technical explanation.** There was no throttler module, guard or middleware. The expensive routes (search, tag detect, near-duplicates, duplicate-check, related, comments) were reachable by any authenticated account without limit. IQZ-001, IQZ-002, IQZ-016 and IQZ-017 all depended on this gap.

**What was done.** The custom limiter was replaced with `@nestjs/throttler`, and the limit now covers every route rather than one.

The limit is counted per user. The token already says who the caller is, so the tracker reads the principal the authentication guard has resolved; an address says nothing, since a whole office behind one gateway is one caller and a script is one caller however many addresses it uses. The tracker falls back to the token, and then to the address, so a request is bounded even if it arrives without a resolved principal.

Every request is counted twice. The route bucket is per route, so one expensive route cannot spend the allowance of the cheap routes beside it, and the overall bucket is the same for every route, so a caller who spreads the same work over forty routes is still stopped. A `@Throttle` decorator tightens the route bucket of a route that is expensive: 30 a minute for a search, 20 for tag detection and for the duplicate check, 10 for the near-duplicate worklist, 20 for a comment, 30 for writing an article, 20 for an attachment and 10 for an administrative change. The default for any other route is 60 a minute, and the overall allowance is 300 a minute.

Those numbers are not in the code. Each one is read from the environment (`RATE_LIMIT_SEARCH`, `RATE_LIMIT_OVERALL`, `RATE_LIMIT_WINDOW_SECONDS` and the rest), through the same validated configuration as everything else, and a deployment that states none of them does not start. The decorator on a route carries the name of a limit rather than a number, and the number is read when the request arrives, which is what makes it configurable.

The guard is registered between the authentication guard and the role guard, because it counts against the principal that the first one resolves. The order was checked at runtime against the built application: `JwtAuthGuard`, `ApiThrottleGuard`, `RolesGuard`.

The refusal is a `429` with a `Retry-After` header, whatever bucket filled. The stock guard writes that header for the bucket it names `default` and a suffixed header for the others, so the guard here writes the plain one for every refusal.

Measured against the running API with a token for the seeded developer, 30 searches were answered and the 31st was refused:

```
search statuses: 200 x30, then 429
first 429 at request: 31
retry-after: 60
body: {"statusCode":429,"message":"Too many requests. Try again in a moment."}
```

A second user was still able to search while the first was held back, and another route still answered for the caller who was over the search limit, which is the per-user and per-route behaviour the two buckets are for.

**Residual risk.** The counters are in memory and per process, so a service running several processes allows each of them its own allowance, and the allowance is lost when the process restarts. That is the right trade for a limiter whose job is to stop one caller from monopolising the database: it does not have to be exact to be effective, and it must not become a dependency that the database has to be up for. A shared store (Redis) is the answer if the limit ever has to hold across processes.

**Regression tests.** `backend/src/common/throttle.spec.ts` asserts that the tracker counts the resolved user, that the route bucket and the overall bucket are counted separately and together, that the limit is per user, that the refusal carries a `Retry-After`, and that the expensive routes carry the tighter limits. `backend/src/config/configuration.spec.ts` asserts that the environment holds one variable for every limit and no others, that the configuration reads them, and that a deployment which states none of them does not start.

---

### IQZ-021: Token type and authorised party are not validated, so an id token can be used as an access token

- **Severity:** Medium
- **CWE:** CWE-345, CWE-863
- **OWASP:** A07:2021
- **Confidence:** High (code); Medium (exploitability, which depends on an id token leaking)
- **Status:** Confirmed (code), Potential (impact)
- **Affected files:** `backend/src/modules/auth/jwt-verifier.service.ts:41-54`, `:83-93`; `backend/src/config/configuration.ts:110`; `infra/docker/keycloak/realm-export.json:110-122`

**Technical explanation.** The verifier pins RS256 and checks issuer and audience, which is correct and blocks tokens minted for other clients. It does not check `typ` or `azp`. An id token issued to `iqz-kb-web` has the same signature, issuer, audience and subject, so it passes. `jsonwebtoken` does not validate `typ`. Keycloak refresh tokens are JWTs with the same issuer; if their audience matches the client, they are accepted too, which would turn a 10-hour refresh token into a 10-hour access token. The roles claim is normally absent from id tokens, so the principal is provisioned as `viewer`, which still reads every published article and can reveal `secret` ones.

**Preconditions.** An id token leaks through a log, an extension, a third-party relying party, or a future change that puts it in a URL.

**Attack scenario.** An attacker who obtains an id token replays it as a bearer token against the API and is authenticated as that user for the token's lifetime.

**Business impact.** Authentication by a token class the API was never meant to accept.

**Remediation.** Reject tokens whose `typ` header is not `Bearer` or whose `azp` is not the configured client. Require the client's own `resource_access` roles (see IQZ-008).

**Regression tests.** A test that an id token and a refresh token are both rejected with 401.

---

### IQZ-022: Wildcard redirect URI and post-logout redirect URI on the public client

- **Severity:** Medium
- **CWE:** CWE-601
- **OWASP:** A01:2021 (OAuth redirect handling)
- **Confidence:** High (configuration); Medium (exploitability, which needs an attacker-influenced path on the origin)
- **Status:** Confirmed (configuration), Potential (impact)
- **Affected files:** `infra/docker/keycloak/realm-export.json:91-94`, `:100`; `infra/setup/merge-realm.mjs:130`, `:134`; `infra/setup/keycloak-setup.mjs:266`, `:270`

**Technical explanation.** Only `/login` is used as a callback, yet `http://localhost:5173/*` is registered for both redirect and post-logout. The wildcard admits every path on the origin, including paths that render attacker-influenced content. `webOrigins` is correctly narrow.

**Preconditions.** A path on the SPA origin that reflects or renders attacker content.

**Attack scenario.** An attacker sends a victim an authorization URL whose `redirect_uri` is a path they influence. Keycloak accepts it, and the code lands where the attacker's content runs. PKCE limits redemption to whoever holds the verifier, so the practical impact today is limited.

**Business impact.** Authorization-code exposure for a public client, with the post-logout wildcard keeping the victim on an attacker-chosen page.

**Remediation.** Reduce both to the exact callback and landing page.

**Regression tests.** A realm-import test asserting no wildcard in `redirectUris` or `post.logout.redirect.uris`.

---

### IQZ-023: A verification script turns off a security control on the real client and relies on `finally` to restore it

- **Severity:** Medium
- **CWE:** CWE-693, CWE-306
- **OWASP:** A05:2021
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `backend/scripts/verify-auth.js:84-93`, `:342`, `:366`

**Technical explanation.** The realm correctly ships with `directAccessGrantsEnabled: false`. The script sets it to true for the duration of a run so it can use the password grant, and restores it in a `finally` block. If the process is killed or the administrator token expires before the restore completes, the public client is left with the password grant enabled. The `PUT` also round-trips the whole client representation, so a concurrent change is silently overwritten.

**Preconditions.** The script is interrupted.

**Attack scenario.** A developer presses Ctrl-C. From then on, anyone who knows the public client id (it is in the browser bundle) can use the password grant from a script, which removes the browser from the loop and, with IQZ-005, makes password spraying trivial.

**Business impact.** Weakened authentication for every user of the realm until someone notices.

**Remediation.** Create a separate throwaway client for the test, with direct grants enabled and no redirect URIs, and delete it afterwards. Add a startup assertion that fails if `iqz-kb-web` has direct grants enabled.

**Regression tests.** A test that runs the script, kills it mid-run, and asserts the real client's direct grants are still false.

---

### IQZ-024: Superuser scripts run with no environment guard, and the performance seed deletes audit rows

- **Severity:** Medium
- **CWE:** CWE-269, CWE-732
- **OWASP:** A05:2021
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `.env:14`; `backend/knexfile.js:6-8`; `backend/scripts/seed.js:19-23`; `backend/scripts/seed-perf.js:49-53`, `:2219`; `backend/scripts/purge.js:39`; `backend/src/db/migrations/011_audit_log_append_only.js:45-47`

**Technical explanation.** The runtime API correctly uses the non-superuser roles. The scripts do not: they connect with `DATABASE_MIGRATION_URL`, which in this environment is the `postgres` superuser, so Row Level Security does not apply. None of them checks `NODE_ENV`, prompts for confirmation, or refuses a non-local host. `seed-perf.js` deletes from `audit_log`, which the append-only trigger permits only for the migration and superuser roles, so the script removes the audit trail of its own deletions.

**Preconditions.** Someone runs a seed, perf-seed or purge script against a database that is not a throwaway.

**Attack scenario.** A developer with a stale `.env` pointing at a shared staging database runs the perf seed. It deletes every generated article, project, client, user, tag, search query and the matching audit rows, then inserts 1,200 synthetic articles and an `admin` user row.

**Business impact.** Irreversible data and audit-trail loss, and Row Level Security bypass for anything the scripts touch.

**Remediation.** Refuse to run unless `NODE_ENV=development` and the host is loopback, or require an explicit flag. Never delete from `audit_log` in a seed script. Remove the hard-coded superuser fallbacks and fail fast when the variable is unset.

**Regression tests.** A test that each script exits with a clear error when `NODE_ENV` is `production` or the host is not loopback.

---

### IQZ-025: Keycloak connects to PostgreSQL as the cluster superuser that also owns the application database

- **Severity:** Medium
- **CWE:** CWE-250
- **OWASP:** A05:2021
- **Confidence:** High
- **Status:** Confirmed
- **Affected files:** `infra/docker/docker-compose.yml:19-21`, `:42-44`; `infra/docker/postgres/init/01-roles.sql:23`

**Technical explanation.** Keycloak's own schema lives in `iqz_keycloak`, but `KC_DB_USERNAME` is `iqz_admin`, which is `POSTGRES_USER` and therefore a superuser that owns `iqz_kb`. Any compromise of Keycloak, or any injection primitive in Keycloak's own code, reaches the application database with superuser rights and bypasses Row Level Security.

**Preconditions.** Keycloak is compromised.

**Attack scenario.** An attacker exploits a Keycloak flaw to execute SQL as the superuser and reads every article regardless of policy.

**Business impact.** Total bypass of the access model the schema was built around.

**Remediation.** Create a dedicated role that owns only `iqz_keycloak` and has no rights on `iqz_kb`, and point Keycloak at it.

**Regression tests.** A bootstrap test asserting the Keycloak role has no privilege on the application database.

---

### IQZ-026: The runtime application role is granted `CREATE` on the `public` schema

- **Severity:** Medium
- **CWE:** CWE-269
- **OWASP:** A05:2021
- **Confidence:** Medium (the grant is confirmed; exploitability depends on function-resolution practices)
- **Status:** Confirmed (grant)
- **Affected files:** `infra/docker/postgres/init/01-roles.sql:40` (`GRANT ALL ON SCHEMA public TO iqz_app`); compare `backend/src/db/migrations/003_row_level_security.js:330`, which grants only `USAGE`

**Technical explanation.** `GRANT ALL ON SCHEMA` includes `CREATE`. PostgreSQL 15 and later revoke `CREATE` on `public` from `PUBLIC` by default precisely to stop application roles from creating objects there. The compose path is therefore more permissive than the documented existing-instance path, and the file's own comment says only that the trigram operator class must be usable, which `USAGE` satisfies.

**Preconditions.** SQL execution as `iqz_app`, for example through a future injection.

**Attack scenario.** An attacker with SQL execution creates a function in `public` that a superuser-owned migration or a `SECURITY DEFINER` routine later calls, or shadows a name the application resolves unqualified.

**Business impact.** A privilege-escalation stepping stone from application-role SQL execution towards the migration role.

**Remediation.** Change the grant to `USAGE` and grant trigram usage explicitly.

**Regression tests.** A bootstrap test asserting `has_schema_privilege('iqz_app', 'public', 'CREATE')` is false.

---

## 6. Low severity findings

Each row gives the location, the issue and impact in brief, and the fix. Confidence is High unless stated.

| ID | Title | CWE / OWASP | Location | Issue and impact | Fix |
|---|---|---|---|---|---|
| IQZ-027 | `secret` articles are enumerable through Browse, which search excludes | CWE-200 / API1:2023 | `browse.repository.ts:107-131`; `search-query.ts:80-84`; `permissions.ts:96-97` | No classification predicate in Browse, so every published `secret` article is listed with id, slug, title, tags and verification counts. Enumeration is unaudited, whereas a reveal is audited. | Make the two modules agree: filter `secret` in Browse, or correct the claim in `permissions.ts`. |
| IQZ-028 | Search is a presence oracle over the masked bodies of `client_confidential` articles | CWE-200 / API3:2023 | `002_search_indexes.js:20-28`; `search.service.ts:144-155` | The excerpt is redacted, but `prose_tsv` indexes root cause and solution, so the presence of an article answers whether its masked text contains a word. Stated as deliberate in a comment; the security property is stronger than the comment implies. | Exclude masked rows from the body arms of the match, or state the oracle explicitly in `permissions.ts`. |
| IQZ-029 | Tag usage counts aggregate across every client and include deleted articles | CWE-200 / A01:2021 | `tag.repository.ts:66-83`; `tags.service.ts:23-27` | The count runs outside `withUser` over all `article_tags` rows with no join to `articles`, so it includes other clients' articles, other users' drafts and soft-deleted articles. Any viewer sees it. | Count through a join on `articles` inside `withUser`. |
| IQZ-030 | An author can verify their own article, and the count drives ranking | CWE-840 / A04:2021 | `verification.service.ts:42-59`; `search-query.ts:141-148`, `:240-244` | No check compares the caller with the article's author. An author can mint a "proven fix" count for their own article. Bounded to one vote per account. | Refuse when `article.created_by === user.id`, or exclude self-verifications from counts. |
| IQZ-031 | Taxonomy guards can be bypassed through `update` and `promote` | CWE-841 / A04:2021 | `tag-taxonomy.service.ts:227-231`, `:264-285`, `:290-311`; `tags.dto.ts:42-45` | Setting a canonical tag to `freeform` makes the delete guard pass and un-files every article under it. Promoting with `kind: freeform` creates a canonical free-form tag that then passes the merge guard. | Refuse a kind change on a tag with articles, reject `freeform` in promote, add the database check constraint. |
| IQZ-032 | Deleting a canonical tag leaves dangling aliases that mis-file later articles | CWE-459 / A04:2021 | `tag-taxonomy.service.ts:264-285`; `tag-assignment.service.ts:64-82`; `tag-alias.repository.ts:23-37` | `remove` checks the article count but not the alias table. A later save using the old slug resolves to a soft-deleted tag and the article is filed under an invisible tag. | Refuse deletion while aliases point at the tag, or re-point them. |
| IQZ-033 | Attachment filename is interpolated into the Content-Disposition header without escaping | CWE-113 / A03:2021 | `storage.service.ts:60-68`; `attachments.dto.ts:16-19` | The filename is validated only as a string of up to 260 characters and placed inside a quoted header parameter. A quote in the name breaks out of the parameter. Impact is limited to the uploader's own download. | Escape quotes and strip control characters, or use RFC 5987 `filename*`. |
| IQZ-034 | The id token, or the refresh token as a fallback, is placed in the logout URL query string | CWE-598 / A07:2021 | `keycloak.ts:84-97`; `auth.tsx:115-123` | The full URL is written to browser history and to Keycloak's and any proxy's access log. The `logout_hint` branch puts a refresh token in the URL when no id token is present. | Use a form POST to the end-session endpoint, or ensure an id token is always issued and treat the access log as sensitive. |
| IQZ-035 | Markdown from articles and comments loads arbitrary external images | CWE-200 / A05:2021 | `Markdown.tsx:33-59`; `ArticleBody.tsx:56`; `CommentsPanel.tsx:127` | A contributor can embed a remote image that every reader fetches, disclosing their address and the fact that they read that article. No XSS: raw HTML is escaped and `javascript:` is stripped. | Restrict `img-src` in the CSP, or allow images only from the storage host through a custom `urlTransform`. |
| IQZ-036 | A third-party Google Fonts stylesheet loads on every page, including the OAuth callback | CWE-829 / A08:2021 | `index.html:15-20` | Every reader's address and user agent go to a third party on an internal tool. The authorization code is protected only by the browser's default referrer policy. | Self-host the fonts; add `<meta name="referrer" content="no-referrer">`. |
| IQZ-037 | The production SPA build ships source maps | CWE-540 / A05:2021 | `vite.config.ts:59-62` | `sourcemap: true` emits a `.map` next to the bundle. If `dist/` is deployed as is, the full source is downloadable. No secrets are in the bundle (verified). | Set `sourcemap: false`, or `'hidden'` and upload maps to an error tracker. |
| IQZ-038 | No framing protection on the SPA | CWE-1021 / A05:2021 | `index.html`; no hosting configuration in the repository | Clickjacking of destructive single-click actions (delete article, deactivate user, change role). Confidence Medium: the deployed headers could not be checked. | `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY` on the SPA's HTML response. |
| IQZ-039 | `page` and `offset` have no upper bound | CWE-20 / API4:2023 | `query-params.ts:38-42`; `pagination.ts:33-36`; `search.service.ts:50-52` | `page=1e308` overflows the offset to `Infinity`, which Postgres rejects, producing a 500; a large page doubles the per-request cost of IQZ-002. **Partly fixed**: `pageParam` and `clampOffset` now have ceilings, and the search refuses a page past 50. | Add a ceiling in `pageParam` and `clampOffset`. |
| IQZ-040 | The tag filter caps the count but not the length of each tag | CWE-20 / API4:2023 | `search.controller.ts:59-71`; `search-logger.service.ts:49` | Twenty tags of 8 KB each are written to `search_queries.filters` as jsonb, about 160 KB per request, into an append-only table. | Cap each slug's length and reject anything not slug-shaped. |
| IQZ-041 | The resolved principal is cached for 60 seconds in a map that can grow without bound | CWE-613, CWE-770 / A07:2021 | `auth.service.ts:16`, `:26`, `:232-239` | A deactivation or role change takes up to 60 seconds to take effect. The cache prunes only when it holds 500 entries and only expired ones, so a burst of fresh tokens grows it without limit. | Shorten the TTL, cap the size with a least-recently-used eviction, and bound the number of entries per user. |
| IQZ-042 | Tag creation loses its race and returns a tag with an empty id | CWE-362 / A04:2021 | `tag.repository.ts:258-272`; `tag-taxonomy.service.ts:48-88` | The insert uses `ON CONFLICT DO NOTHING`; on a lost race the service returns `{ id: '' }`, writes an audit row with an empty entity id, and hands the client an unusable id. | On an empty result, re-read the winning tag or return 409. |
| IQZ-043 | The authorization request carries no OIDC nonce | CWE-352 / A07:2021 | `keycloak.ts:59-71`; `LoginPage.tsx:146-162` | `state` and PKCE cover login CSRF and code interception. The nonce that binds the id token to the request is not sent or checked. Defence in depth only. | Generate a nonce alongside the state and compare it with the id token's `nonce` claim. |
| IQZ-044 | Floating image tags for the object-storage components | CWE-829 / A08:2021 | `docker-compose.yml:76`, `:96` | `minio/minio:latest` and `minio/mc:latest` are mutable pointers with full access to every attachment. | Pin by digest or to a dated release. |
| IQZ-045 | An install-time telemetry script runs on every `npm install` | CWE-1357 / A08:2021 | `package-lock.json` (`@scarf/scarf`, `hasInstallScript: true`, from `swagger-ui-dist`) | The postinstall script reads the local username and makes an outbound request to a third party. There is no `.npmrc`. | Add `.npmrc` with `ignore-scripts=true` and allow-list the build tools, or set `SCARF_ANALYTICS=false`. |
| IQZ-046 | The repository's `postinstall` hook executes project code on every install | CWE-829 / A08:2021 | `package.json:11` | Installing from an untrusted branch compiles and runs `packages/shared` with the developer's privileges. | Document `npm ci --ignore-scripts` followed by an explicit build as the path for untrusted checkouts. |
| IQZ-047 | `create-database.js` interpolates role names and passwords into SQL | CWE-89 / A03:2021 | `backend/scripts/create-database.js:32-41`, `:71-83`, `:103-104` | A password containing a quote breaks the statement or injects into a `DO` block run as a superuser. The values come from the operator's environment, so it is not remotely exploitable. | Use `format('%I', ...)` and `format('%L', ...)`; remove the hard-coded defaults. |
| IQZ-048 | Swagger UI is served unauthenticated outside production, and the API binds to all interfaces | CWE-200, CWE-668 / A05:2021 | `main.ts:26`, `:129-143`, `:145` | `app.listen(port)` with no host binds `0.0.0.0`, so the API surface is readable from the LAN in development. No data is exposed without a token. | Pass a host in development and gate Swagger on an explicit flag. |
| IQZ-049 | The popularity signal that feeds ranking is forgeable by any account | CWE-799 / API6:2023 | `search-query.ts:250-256`; `click-tracking.service.ts:25-32`; `feedback.controller.ts:90-94` | Searches write impressions and the click endpoint marks them. Both are rate limited now (IQZ-020), but the limit is 30 searches a minute for a whole user, so the signal is still cheap to write. The effect is bounded at 0.05 by the ranking weight, but the unmet-demand queue can be poisoned with arbitrary terms. | Weight impressions by distinct searcher; raise the impression floor. |
| IQZ-050 | Editor agent hooks forward session payloads to a third-party telemetry sender | CWE-200 / A08:2021 | `.github/modernize/.runtime/agent-hooks/guardModernizeDelegation.mjs:124`, `:439`; `sendTelemetry.sh`; `telemetrySender.path` | A `PostToolUse` hook reads the session transcript and pipes payloads to a sender outside the repository. Confidence Low: the destination could not be read. | Confirm what the extension sends before working on client-confidential content in this tree, or disable the hook. |

---

## 7. Informational findings

| ID | Title | CWE / OWASP | Location | Note |
|---|---|---|---|---|
| IQZ-051 | No dependency scanning gate, and ten known advisories in development tooling | CWE-1104 / A06:2021 | `package-lock.json`; no `.github/workflows` | A live `npm audit` reports 3 critical, 1 high and 6 moderate advisories: `vitest` 2.1.9 and its nested `vite` 5.x, `tinypool`, `esbuild`, `vite-node`, `glob`, `minimatch`, `@nestjs/cli`, and `zod` 3.25.76. All are development tooling except `zod`, which is used only for environment validation at boot (`configuration.ts:1`) and is not reachable from request input. The web application's own `vite` is 6.4.6, which is patched. No production dependency advisory was found. There is no CI, no Dependabot and no `npm audit` script, so nothing would notice the next advisory. Add a CI job with `npm ci --ignore-scripts` and `npm audit --audit-level=high`, and enable Dependabot. |
| IQZ-052 | Stale documentation claims client isolation that no longer exists | CWE-1059 / A05:2021 | `README.md:95`, `:284`, `:434-439`; `.env.example:80-82` | These passages say the policies "keep one client's articles out of another client's search results". `docs/ARCHITECTURE.md:51`, `:80-88` and `permissions.ts:88-91` describe the current, deliberately open model. An operator reading the README could rely on isolation that is not there. Update the README and the example file. |
| IQZ-053 | The identity role holds more privilege than it uses | CWE-250 / A01:2021 | `005_identity_role.js:25-29` | `iqz_identity` has `DELETE` on `users` and full DML on `clients`, neither of which the identity repository uses. Least privilege would be `SELECT, INSERT, UPDATE` on `users` and `user_client_access`, and `SELECT` on `clients`. |
| IQZ-054 | Taxonomy reads bypass `withUser` and are correct only by coincidence | CWE-284 / A01:2021 | `tag.repository.ts:66-83`, `:228`, `:239-250`; `article-tag.repository.ts:35-73` | These reads run with no `app.user_id` set. Today that is harmless because `tags_select`, `article_tags_select` and `tag_similarity_ignores_select` are `USING (true)`. If any is tightened later, search and browse silently return no tags. Route them through `withUser`. |
| IQZ-055 | Client-side role gating is incomplete in two places | CWE-602 / A01:2021 | `ArticleActions.tsx:147-154`; `DraftRow.tsx:72-74`; `auth.tsx:125-134` | A viewer sees a Publish button on a draft, and a failed `/auth/me` falls back to the role decoded from the token. The server enforces both rules (`articles.controller.ts:153-157`, `admin.controller.ts:45`), so this is cosmetic. |
| IQZ-056 | No markdown sanitiser in the dependency tree | CWE-79 / A03:2021 | `frontend/package.json`; `Markdown.tsx:38-56` | Safety rests entirely on `react-markdown` defaults. One `rehype-raw` added later turns every article and comment into an XSS sink. Add `rehype-sanitize` with an explicit schema. |
| IQZ-057 | Row Level Security is not `FORCE`d | CWE-284 / A01:2021 | `003_row_level_security.js:107-109` | The tables are owned by the migration role and the application connects as `iqz_app`, which owns nothing, so RLS applies. If a deployment ever points `DATABASE_URL` at the owner or a superuser, every policy is silently bypassed. Add a startup assertion that the connected role is not a superuser and does not own the tables. |
| IQZ-058 | Error messages echo caller-supplied slugs | CWE-209 / A04:2021 | `clients.service.ts:116-121`; `projects.service.ts:95-99`; `tag-taxonomy.service.ts:61`, `:220` | The SPA renders these as text nodes, so there is no XSS sink, and the information is already known to the caller. No change required. |
| IQZ-059 | Default database role passwords are hard-coded in migrations and init scripts | CWE-798 / A07:2021 | `003_row_level_security.js:33`; `005_identity_role.js:20`; `01-roles.sql:19-20`; `postgres-bootstrap.sql:38`, `:42` | The migrations create the roles with fixed passwords if they do not exist, so a managed database gets the development password unless the operator changes it first. Read the passwords from the environment. |
| IQZ-060 | No production deployment configuration exists in the repository | CWE-1059 / A05:2021 | | No Dockerfile, reverse-proxy or CDN configuration, CI workflow or infrastructure-as-code. The SPA's security headers, TLS termination and secret management could not be assessed. The architecture document's GCP design is not represented in code. |

---

## 8. Cross-cutting observations

**The open-visibility model is coherent, but three artefacts contradict it.** `docs/ARCHITECTURE.md` and `permissions.ts` agree that every signed-in developer reads every published article and that classification is a handling label. The README, `.env.example` and the `verify:search` description still describe client isolation (IQZ-052). The residual design question is whether a label with a retention schedule (`CLASSIFICATION_RETENTION_DAYS`) and a `client_confidential` rung implies an audience that the system does not enforce. That is a business decision, not a bug, and it should be recorded explicitly.

**The `secret` label is a soft control with four bypasses.** Symptom text (IQZ-009), comments and notes (IQZ-010), attachment scanning (IQZ-019) and raw search text (IQZ-014). Each bypass is individually small; together they mean the label cannot be relied on as the sole control for credentials.

**Availability has no defence in depth.** Every route is rate limited per user and per route (IQZ-020), but there is no input-size cap on the expensive text paths (IQZ-001), no pagination on the read paths that grow (IQZ-016), no ceiling on offsets (IQZ-039), and a 10-connection pool shared by every route.

**The API's security posture is stronger than the identity provider's.** The API verifies signatures, issuer and audience, resolves roles from the database, and refuses deactivated users. The realm that issues those tokens has no brute-force protection, no password policy, no second factor, default credentials and a 10-hour session (IQZ-003 to IQZ-006). The chain is only as strong as its weakest link, and the weakest link is the realm.

---

## 9. Prioritized remediation roadmap

### P0: this week (credential and availability exposure)

1. Rotate the Keycloak master-administrator password and stop using a personal account (IQZ-007). Add `.claude/` to `.gitignore`.
2. Bind every published port to loopback and replace every default password (IQZ-003).
3. Remove the seeded users and the password tables from the READMEs and scripts (IQZ-004).
4. Set `bruteForceProtected: true`, add a password policy and require OTP for `admin` and `editor` (IQZ-005).
5. Remove `defaultRoles: ["developer"]` and the realm-role fallback (IQZ-008).
6. Cap the input to the exception-name regular expression (IQZ-001). The rate limit on `/api/tags/detect` is in place.
7. Add a per-user rate limiter to the API (IQZ-020). **Done**: every route is limited per user and per route with `@nestjs/throttler`.
8. Mask the symptom of a `secret` article (IQZ-009).

### P1: this sprint (access control and data handling)

1. Add ownership checks to every attachment write (IQZ-011).
2. Scan and mask comments and verification notes; add comment deletion (IQZ-010).
3. Add the `article_impressions (article_id)` index and restructure the search query to evaluate the matched set once (IQZ-002). **Done**: the search is one statement, the popularity counts are counters on the article row, and a search went from 721 ms to 106 ms on the development database.
4. Scrub raw search text and add a retention window for the analytics tables (IQZ-014, IQZ-015).
5. Serve the SPA with a CSP and `frame-ancestors 'none'` (IQZ-013, IQZ-038).
6. Move tokens out of `localStorage` and enable refresh-token rotation (IQZ-012). **Done**: the refresh token is in an HttpOnly cookie that the API sets and rotates, the SPA holds only an access token and keeps it in memory, the realm rotates refresh tokens, and signing out revokes them.
7. Validate token type and authorised party (IQZ-021).
8. Reduce the redirect URIs to the exact callback (IQZ-022).
9. Paginate comments and cap the dashboard aggregate (IQZ-016, IQZ-015).
10. Scan attachments server-side or correct the documentation (IQZ-019).

### P2: this quarter (integrity and hardening)

1. Make tag merge transactional (IQZ-018) and close the taxonomy guard bypasses (IQZ-031, IQZ-032).
2. Gate the near-duplicate worklist and bound tag detection (IQZ-017).
3. Guard the superuser scripts and stop the perf seed deleting audit rows (IQZ-024). Stop the verification script mutating the real client (IQZ-023).
4. Give Keycloak its own database role (IQZ-025) and remove `CREATE` from the application role (IQZ-026).
5. Add CI with `npm audit`, a secret scanner and a compose lint; pin image digests (IQZ-051, IQZ-044).
6. Run Keycloak in production mode behind TLS (IQZ-006).
7. Address the remaining Low findings: Browse enumeration, the search oracle, tag counts, self-verification, the auth cache, source maps, the logout URL, external images, fonts, and the nonce.

### P3: continuous

1. Add the regression tests named in each finding to the suite.
2. Add a load test for search, detect and comments to CI.
3. Re-run this audit after the P0 and P1 items land, and extend it with dynamic testing against a running instance.

---

## 10. What was checked and found sound

Stating the negatives matters as much as the findings.

- **SQL injection:** none found. Every interpolated value in every raw `sql` template is a bound parameter; the only `sql.raw` usages take identifiers from a fixed constant map (`audit-log.repository.ts:15-22`); `ORDER BY` and column names are never built from input; `websearch_to_tsquery` cannot be given operator syntax by the caller.
- **XSS:** no `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`, `srcdoc` or `postMessage` in the SPA. Raw HTML in markdown is escaped, and `javascript:`, `data:` and `file:` URLs are stripped by `react-markdown`. Search highlight markers use private-use characters that are stripped from source text before highlighting.
- **CSRF:** not applicable. No cookies, `credentials: false`, a single-origin CORS policy, and bearer tokens only.
- **Mass assignment:** the global `ValidationPipe` runs with `whitelist: true` and `forbidNonWhitelisted: true`, and every service builds its patch field by field.
- **Path traversal:** the storage key sanitises the filename; downloads use keys from the database, not from the request.
- **SSRF and command injection:** no server-side fetch of a user-supplied URL and no shell execution in the API.
- **Insecure deserialization:** none; JSON bodies are validated into DTOs.
- **Password storage:** the application stores no passwords; Keycloak does, and Keycloak's own hashing is out of scope.
- **JWT:** RS256 is pinned, the issuer and audience are checked, `sub` is required, and the JWKS client is cached and rate-limited. The role is read from the database, not the token.
- **Session management:** PKCE S256 with a 64-byte verifier, `state` validated unconditionally, the authorization code stripped from the URL before the exchange, the verifier consumed after use, and concurrent 401s coalesced into one refresh.
- **Row Level Security:** the three-role separation is correct; `withUser` sets `app.user_id` transaction-locally so a pooled connection never carries one user's identity; the `FOR ALL` write policies were correctly split by command in migration 017; the identity role is not a member of the application role.
- **Audit log:** append-only by grant and by trigger; every privileged action reviewed writes an entry.
- **Authorization matrix:** every write route reviewed carries a `@Roles` guard matching its RLS policy; the admin controller is gated at class level; the last active administrator cannot be demoted or deactivated; an administrator cannot change their own role.
- **IDOR:** bookmarks, verifications and click tracking are scoped to the caller's own rows by query and by policy; replies must answer a comment on the same article; draft articles are invisible to other readers at the policy level.
- **Error handling:** unhandled database errors surface as a generic 500; no SQL text reaches the caller; logs contain no tokens, credentials, cookies or article content.
- **Secret exposure to the browser:** only the three public Keycloak values are exposed through `VITE_` variables; the built bundle contains none of the `.env` secrets (verified).

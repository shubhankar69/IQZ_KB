# IQZ KB: Architecture

**Status:** Approved for Phase 0 implementation
**Version:** 0.4 (final planning baseline)
**Date:** 2026-11-23

---

## 1. Purpose

IQZ KB is an internal developer knowledge base for IQZ. Developers working across multiple client projects hit recurring technical issues daily. Before debugging, they search IQZ KB to check whether the problem is already known and solved. Whatever the actual fix turns out to be, it gets written back into IQZ KB so the next developer finds it.

**This is a fix-retrieval system, not a wiki.** A wiki is browsed; a fix-retrieval system is searched under pressure while a build is red. That distinction drives every decision below:

- Search must beat "ask in Slack" on time-to-answer, or the system is abandoned.
- Articles are structured by *symptom → cause → fix*, not freeform prose, or they are unfindable.
- The highest-value signal is **"did this fix actually work?"**: a confidently-surfaced wrong fix is worse than no result at all.

### Goals

1. A developer can find a known fix in **under 30 seconds** from an error message or a vague description.
2. Capturing a fix is cheap enough that developers do it as a natural part of solving an issue.
3. Client confidentiality is enforced structurally, not by convention.
4. Duplicate problems across clients are linked, so a fix in one project helps every other project.

### Non-goals (v1)

- No client-facing portal. IQZ employees only.
- No AI/ML features of any kind: not semantic search, not drafting, not summarization. v1 search is deterministic.
- No git provider integration (GitHub/GitLab). Articles are self-contained snapshots.
- No bulk import of existing documents. Content enters through explicit, human-driven writes.

---

## 2. Locked decisions

| Area | Decision |
|---|---|
| Backend | NestJS (Node 22 LTS), TypeScript, REST + OpenAPI (`@nestjs/swagger`) |
| Frontend | React 18 + TypeScript + Vite, React Router, TanStack Query, Tailwind + shadcn/ui |
| Data access | Prisma (typed client + raw SQL) + Prisma Migrate |
| Database | PostgreSQL 16 (Cloud SQL in GCP, local Docker in dev) |
| Search | PostgreSQL full-text (`tsvector`) + `pg_trgm` + error fingerprint, all in the primary DB |
| Auth | Keycloak (cloud) as OIDC provider; the SPA holds a bearer token and the API is an OAuth2 resource server. Roles are **client** roles on `iqz-kb-web` |
| Authorization | Shared database + RBAC, enforced in the service layer and in the application's own read rules |
| Object storage | Google Cloud Storage, V4 signed URLs |
| Secrets | Secret Manager; Cloud KMS where a managed key is needed |
| Compute | Cloud Run (web + api + keycloak) |
| Infra as code | Terraform (google provider) |
| Publish workflow | **Direct publish**, no review queue |
| Data isolation | Shared DB + role-based access. A developer reads the published articles of the clients they are granted; `client`/`project` decide that, and `classification` is a handling label, except for `secret`, which is an access control as well |
| Artifacts | Inline code blocks + attached files |
| Git integration | **Not included** |
| AI | **Not included** in v1 |
| External visibility | **Internal to IQZ only** |
| Scale target | <50 developers, hundreds to low-thousands of articles |
| Production network path | **Decided at deploy time** (Terraform left configurable) |

---

## 3. Users, roles, and access model

### Roles

| Role | Capabilities |
|---|---|
| `admin` | Everything. Manage users, clients, projects, tag taxonomy, client access grants, audit log, retention policies |
| `editor` | Publish, curate the tag taxonomy, flag articles outdated and put them back, archive and restore, manage duplicate/superseded links. Cannot manage users or client access |
| `developer` | Create and publish articles, comment, verify fixes, attach files, propose tags |
| `viewer` | Read and search only |

Roles originate in Keycloak and arrive in the OIDC token claims. The API maps them to application permissions; no role logic lives in the frontend.

**Client roles, not realm roles.** The roles live on the `iqz-kb-web` client rather than in the realm. The realm is shared with other applications, and generic names like `admin` or `viewer` would sit in it next to everyone else's. A client role is namespaced (`iqz-kb-web:admin` is unambiguous) and it arrives in `resource_access['iqz-kb-web'].roles` rather than `realm_access.roles`. The API reads the client's roles and falls back to realm roles only for a realm configured that way.

### Two dimensions: who can see it, and how it is surfaced

Every article carries a **classification**: how sensitive it is, and therefore how it should be surfaced.

**Visibility follows the grants.** A developer reads the published articles of the clients they have been granted, and the articles that belong to no client at all. Curators (`editor`, `admin`) read everything, and a draft stays private to its author and to curators.

Articles also record `client_id` and `project_id`. They say where an issue came from, drive the Browse grouping, and decide who may read the article.

**Classification**: see §7.

#### What there was, and why it went

The `scope` column (`general`, `client`, `project`) used to carry the *audience* dimension: one client's articles would not surface in another client's search results. It was removed in migration `006_remove_scope`, together with the `article_scope` enum and the constraint that tied scope to classification.

What replaced it is a set of rules about what is visible, and the rules are simpler than the column was:

| What | Visible to |
|---|---|
| Published and outdated articles | The developers granted the article's client, and curators (`editor`, `admin`) |
| Published and outdated articles that belong to no client | Every signed-in IQZ developer |
| Draft articles | Their author, and curators |
| Clients | The developers granted the client, and curators |
| Projects | The developers granted the project's client, and curators |

The client and project catalogue is scoped with the articles, because the two have to agree. Migration `030_clients_and_projects_are_open` opened the catalogue on the argument that an article names the client it came from, so the row that names the client cannot be hidden from a reader who can read the article. The argument holds in both directions: a reader who cannot read a client's articles has no use for the client's name, and a search facet or a browse tree built from the grants describes exactly the corpus that reader can see.

Client grants live in `user_client_access`. They decide what a developer may read. A Keycloak group named `client-acme` grants the client whose slug is `acme`; the grants are reconciled on every sign-in: those sourced from Keycloak are replaced wholesale, so revoking the group revokes the grant at the next sign-in. Grants made by hand in the admin console are left alone by that reconciliation.

#### The years it was open, and why that ended

Migrations 006 and 030 opened the reads to every signed-in developer, on the reasoning that IQZ developers already hold every client's code, so gating the knowledge base on client access added friction without adding protection. On the development database that did not match the grants: `dev@iqz.test` held one live grant, Acme Corporation, and could read 1,079 published articles across twelve clients, the names of all twelve clients, and all 25 of their projects.

Migration `031_reads_are_scoped_to_the_grants` brought the read policies back to the grants. It is a new migration rather than an edit to 006 or 030, because a migration that has been applied does not run again.

### Defense in depth

1. **Service layer.** The services decide who may do what: an author may revise their own article, a curator may revise anyone's, and deleting is narrower still. The rules live in the shared package so the button in the UI and the check in the API cannot disagree.
2. **The read rules in the application.** They are in `backend/src/db/visibility.ts`, and every query that reads a client, a project or an article carries them: the published and outdated articles of the clients the caller is granted, the ones that belong to no client, the caller's own articles, and anything at all for an editor or an admin. A missing `WHERE` clause in application code cannot leak another client's article or a draft the caller was never meant to see, and neither can a connection that bypasses the database's policies. The one read that is not about a client grant follows the same shape and lives with the repository that makes it: the unmet-demand dashboard shows an administrator every failing search and everybody else only their own, and a raw query is usually a stack trace.
3. **Rate limits.** Every route is limited per user, so the rate at which the server is worked is not the caller's to choose. The numbers come from the environment (`RATE_LIMIT_*`) and the application holds none of its own, so a deployment states the rates it runs at and does not start if it states none. The counters are in memory, so the limit holds per process; a shared store is the answer if it ever has to hold across processes.

The first two are required of each other. The service layer is for correctness of business rules; the read rules are the backstop against a future bug. The third is for availability: it bounds the work one caller can ask for, and nothing else does.

**There is no third layer in the database.** Row Level Security used to hold the same read rules as policies, and migration `2_remove_row_level_security` dropped them: they were a second copy of rules the application already enforces, and a second copy is a copy that can drift. A connection that bypasses the policies used to turn every one of them off at once, so the rules are in the application, where they hold whichever role the application connects as. `npm run verify:roles` checks this end to end for all four roles, and `backend/src/db/visibility.integration.spec.ts` checks it against a real database on a superuser connection, where the policies do not apply and where nothing else filters either.

**What a row knows about itself.** Every table carries the same six audit columns: when it was written and by whom, when it was last changed and by whom, when it was deleted and by whom. A deleted row is kept rather than removed, and every read asks for the rows that are still there. See §4 for why the hiding is in the application and not in the policies.

---

## 4. Domain model

> The full column-by-column reference (tables, constraints, indexes
> and roles) is in [SCHEMA.md](SCHEMA.md).

### Entity relationship

```
users ──┬── user_client_access ──> clients ──> projects ──> articles
        ├── verifications ──────────────────────────────┤
        ├── comments ───────────────────────────────────┤
        ├── article_revisions ──────────────────────────┤
        ├── bookmarks ──────────────────────────────────┤
        ├── article_views ──────────────────────────────┤
        └── search_queries ──> article_impressions ─────┘
article_tags ──> tags ──> tag_aliases
articles ──> article_code_blocks
articles ──> attachments
```

### Schema

#### Core

```sql
CREATE TYPE article_status    AS ENUM ('draft', 'published', 'outdated', 'archived');
CREATE TYPE data_classification AS ENUM (
  'general_knowledge', 'client_internal', 'client_confidential', 'secret'
);
CREATE TYPE tag_kind          AS ENUM (
  'technology', 'category', 'error_code', 'environment', 'layer', 'freeform'
);
CREATE TYPE verification_outcome AS ENUM ('worked', 'did_not_work', 'different_cause');
```

```sql
CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  keycloak_sub   text NOT NULL UNIQUE,
  email          text NOT NULL UNIQUE,
  display_name   text NOT NULL,
  role           text NOT NULL CHECK (role IN ('admin','editor','developer','viewer')),
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE clients (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  slug        text NOT NULL,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  repo_url    text,
  tech_stack  text[] NOT NULL DEFAULT '{}',
  status      text NOT NULL DEFAULT 'active',
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, slug)
);

CREATE TABLE articles (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug             text NOT NULL UNIQUE,
  title            text NOT NULL,
  symptom          text NOT NULL DEFAULT '',
  error_signature  text NOT NULL DEFAULT '',
  error_fingerprint text,
  error_fragment   text GENERATED ALWAYS AS (... ) STORED,
  root_cause       text NOT NULL DEFAULT '',
  solution_md      text NOT NULL DEFAULT '',
  code_text        text NOT NULL DEFAULT '',
  classification   data_classification NOT NULL DEFAULT 'client_internal',
  client_id        uuid REFERENCES clients(id) ON DELETE CASCADE,
  project_id       uuid REFERENCES projects(id) ON DELETE CASCADE,
  version_scope    text,
  status           article_status NOT NULL DEFAULT 'draft',
  duplicate_of_id  uuid REFERENCES articles(id) ON DELETE SET NULL,
  superseded_by_id uuid REFERENCES articles(id) ON DELETE SET NULL,
  author_id        uuid NOT NULL REFERENCES users(id),
  published_at     timestamptz,
  published_by     uuid REFERENCES users(id),
  view_count       integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid REFERENCES users(id),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  updated_by       uuid REFERENCES users(id),
  deleted_at       timestamptz,
  deleted_by       uuid REFERENCES users(id)
);
```

There is no `scope` column, and no check constraint tying scope to classification: the rule that remains is that a project implies a client, and it is enforced in the service layer (`validateAttribution`), not in the database.

### The audit columns

**Every table carries the same six columns** (`created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`, `deleted_by`) so that every row can say who made it, who last changed it, and who removed it. The exceptions are `audit_log`, which is append-only by design,: a log row is an immutable record of something that happened, so "when was this last changed" has no answer to give.

The actor columns the tables already had (`articles.author_id`, `comments.user_id`, `attachments.uploader_id`, `article_revisions.edited_by`) were **renamed** to `created_by` rather than copied into it. Two columns that mean the same thing is how a table ends up with two different answers to "who wrote this", and the copy is the one that is wrong.

`user_client_access` is the one table where the subject of a row and the actor who made it are different people: a row says *user X has access to client Y*, and an administrator granted it. So `user_id` stays as the subject and `created_by` is the administrator.

**A deleted row is kept, stamped, and hidden.** The rows a person deletes (articles, tags, clients, projects, attachments, bookmarks, access grants) are not removed: they are stamped with who deleted them and when, and every read asks for the rows that are still there. The deletion is on the record rather than only the absence of the row, and a curator can bring it back.

Two things about that are worth writing down, because both were found the hard way:

- **The hiding is in the application, and it was there before the policies were.** Postgres requires the new row of an `UPDATE` to satisfy the read policies, so a row cannot be updated into a state the read policy hides. The soft delete was rejected by the database with *"new row violates row-level security policy"*. Every read therefore filters, and the policies used to say who may see a row and who may write one. The policies are gone now (migration `2_remove_row_level_security`); the reads still filter, and they filter on the rules in [`backend/src/db/visibility.ts`](../backend/src/db/visibility.ts) and on the `deleted_at` predicates.
- **The write policies were split by command** (`INSERT`, `UPDATE`, `DELETE`) rather than one `FOR ALL`. A `FOR ALL` policy applies to `SELECT` as well, and Postgres treats the policies that apply to a command as alternatives, so a `FOR ALL` write policy silently granted read access too: a developer could read another developer's draft, and the deleter of a row could read the row they had deleted. The rule that survived is the one the application holds: the routes that change something carry the role guard, and the services carry the ownership check.

A deletion can be undone by the hand that made it and by nobody else: a live row may be written by anybody who may write the table, and a deleted row only by the person who deleted it.

#### Search vector columns

```sql
-- Prose: stemmed, weighted. A title match must outrank a code-block match.
ALTER TABLE articles ADD COLUMN prose_tsv tsvector
  GENERATED ALWAYS AS (
      setweight(to_tsvector('english', coalesce(title, '')),      'A')
   || setweight(to_tsvector('english', coalesce(symptom, '')),    'A')
   || setweight(to_tsvector('english', coalesce(root_cause, '')), 'B')
   || setweight(to_tsvector('english', coalesce(solution_md, '')),'D')
  ) STORED;

-- Code and error text: NOT stemmed, so identifiers survive intact.
-- 'english' would mangle NullPointerException / SQLStateException.
ALTER TABLE articles ADD COLUMN code_tsv tsvector
  GENERATED ALWAYS AS (
      setweight(to_tsvector('simple', coalesce(error_signature, '')), 'C')
   || setweight(to_tsvector('simple', coalesce(code_text, '')),        'C')
  ) STORED;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX idx_articles_prose_tsv ON articles USING gin (prose_tsv);
CREATE INDEX idx_articles_code_tsv  ON articles USING gin (code_tsv);
CREATE INDEX idx_articles_title_trgm ON articles USING gin (title gin_trgm_ops);
CREATE INDEX idx_articles_errsig_trgm ON articles USING gin (error_signature gin_trgm_ops);
CREATE INDEX idx_articles_fingerprint ON articles (error_fingerprint);
CREATE INDEX idx_articles_client ON articles (client_id) WHERE status = 'published';
CREATE INDEX idx_articles_project ON articles (project_id) WHERE status = 'published';
```

Because these are `GENERATED` columns, they recompute inside the same transaction as the write. **Search index freshness is zero-lag by construction**: there is no separate index to rebuild and no rebuild lag. This is a direct advantage of Postgres over a separate search engine under a direct-publish workflow.

#### Tags

```sql
CREATE TABLE tags (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          text NOT NULL UNIQUE,
  display_name  text NOT NULL,
  kind          tag_kind NOT NULL,
  is_canonical  boolean NOT NULL DEFAULT false,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tag_aliases (
  alias_tag_id      uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  canonical_tag_id  uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (alias_tag_id, canonical_tag_id),
  CHECK (alias_tag_id <> canonical_tag_id)
);

CREATE TABLE article_tags (
  article_id uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  tag_id     uuid NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  source     text NOT NULL DEFAULT 'author'
             CHECK (source IN ('author','auto_extracted','suggested')),
  PRIMARY KEY (article_id, tag_id)
);
```

#### Code blocks, attachments, and feedback

```sql
CREATE TABLE article_code_blocks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id   uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  position     integer NOT NULL,
  language     text NOT NULL DEFAULT 'text',
  content      text NOT NULL,
  content_hash text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (article_id, position)
);

CREATE TABLE attachments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id     uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  uploader_id    uuid NOT NULL REFERENCES users(id),
  filename       text NOT NULL,
  mime_type      text NOT NULL,
  size_bytes     bigint NOT NULL,
  storage_key    text NOT NULL UNIQUE,
  checksum       text,
  extracted_text text NOT NULL DEFAULT '',
  classification data_classification NOT NULL DEFAULT 'client_internal',
  scan_status    text NOT NULL DEFAULT 'pending'
                 CHECK (scan_status IN ('pending','clean','flagged','blocked')),
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','ready','failed')),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE verifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  outcome    verification_outcome NOT NULL,
  note       text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (article_id, user_id)
);

CREATE TABLE comments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id),
  parent_id  uuid REFERENCES comments(id) ON DELETE CASCADE,
  body_md    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE article_revisions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id  uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  revision    integer NOT NULL,
  snapshot    jsonb NOT NULL,
  edit_summary text NOT NULL DEFAULT '',
  edited_by   uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (article_id, revision)
);

CREATE TABLE bookmarks (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  article_id uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, article_id)
);
```

#### Analytics

```sql
CREATE TABLE search_queries (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid REFERENCES users(id) ON DELETE SET NULL,
  raw_query         text NOT NULL,
  normalized_query text NOT NULL,
  query_kind        text NOT NULL DEFAULT 'text'
                    CHECK (query_kind IN ('text','stack_trace','error_code')),
  filters           jsonb NOT NULL DEFAULT '{}',
  result_count      integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE article_impressions (
  query_id   uuid NOT NULL REFERENCES search_queries(id) ON DELETE CASCADE,
  article_id uuid NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  position   integer NOT NULL,
  clicked    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (query_id, article_id)
);
```

`search_queries` is the raw material for the **unmet demand dashboard** (§5.3), arguably the highest-leverage page for a small team, because it converts the KB from a passive archive into a ranked work queue.

The dashboard that grew out of it reads the other tables the same way: `articles` for what has been written and published, `verifications` for whether the fixes hold up, `article_views` and `articles.view_count` for what people read, and `article_impressions` for what they clicked. Each of those aggregates groups by the moment the row happened, so `articles.created_at`, `articles.published_at`, `verifications.created_at` and `article_views.created_at` carry indexes of their own (migration 005).

#### Audit

```sql
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  actor_id    uuid REFERENCES users(id),
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   uuid,
  meta        jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
```

Every publish, edit, delete, publish-vs-draft transition, classification change, and `secret` content reveal is recorded here.

---

## 5. Search design

Search is the product. This section is the most important part of the document.

### 5.1 Query classification

Incoming queries are classified before retrieval:

| Kind | Detection | Handling |
|---|---|---|
| `stack_trace` | >3 lines, contains `at ` / `Exception` / `Error` / `Traceback` | Extract exception class and top frames; compute fingerprint; switch UI to "exact match" mode |
| `error_code` | Matches `ORA-\d+`, `SQLSTATE[...]`, `HTTP \d{3}`, or a known exception name | Direct tag and fingerprint lookup |
| `text` | Everything else | Full-text + trigram retrieval |

### 5.2 Error fingerprint

Line numbers shift between builds, so they are stripped. The fingerprint is a SHA-256 over the normalized exception class plus the top three frames.

```
normalize(signature) = exception_class + "|" + frame1 + "|" + frame2 + "|" + frame3
fingerprint           = sha256(normalize(signature))
```

Frames are reduced to `package.Class.method`: line numbers and file paths removed. This makes the same bug match across environments and rebuilds.

### 5.3 Retrieval paths

| Path | Mechanism | Precision |
|---|---|---|
| Exact fingerprint | `error_fingerprint = $n` | Highest: same bug, verbatim |
| Full-text | `websearch_to_tsquery('english', q)` against `prose_tsv` | High |
| Code / identifier match | Same query against `code_tsv` | High for identifiers and error codes |
| Fuzzy | `similarity(error_signature, q)` and `title % q` via `pg_trgm` | Medium: catches typos and partial error strings |
| Facet filters | Joins on scope, client, project, tags, status | n/a |

All paths are merged and de-duplicated by article id.

### 5.4 Ranking

```
score = 0.45 * text_rank
      + 0.25 * fingerprint_exact          (binary 0/1)
      + 0.15 * verification_rate          (worked / total verifications)
      + 0.10 * recency_decay              (half-life ~18 months)
      + 0.05 * popularity                 (clicks / impressions)
```

Multiplicative penalties applied after summing:

- `status = 'outdated'` → score × 0.5
- `verification_rate` undefined (no verifications yet) → treated as a neutral 0.5, and the UI badges the article as *low confidence*

The `verification_rate` term is what separates a KB from a wiki. An article that 12 of 15 developers confirmed outranks a newer, plausible-looking one with no track record.

### 5.5 Illustrative query

```sql
WITH params AS (
  SELECT websearch_to_tsquery('english', $1) AS tsq,
         $2::text  AS fingerprint,
         $3::text  AS fragment
)
SELECT a.id, a.title, a.slug, a.classification,
       ts_rank_cd(a.prose_tsv, p.tsq)          AS text_rank,
       ts_headline('english', a.solution_md, p.tsq,
                   'MaxFragments=2,MaxWords=25,MinWords=12') AS snippet,
       (a.error_fingerprint = p.fingerprint)   AS fingerprint_exact,
       (a.code_tsv @@ p.tsq)                   AS code_match,
       v.worked_count, v.total_count
FROM articles a
CROSS JOIN params p
LEFT JOIN LATERAL (
  SELECT count(*) FILTER (WHERE outcome = 'worked')      AS worked_count,
         count(*)                                        AS total_count
  FROM verifications WHERE article_id = a.id
) v ON true
WHERE a.status = 'published'
  AND (a.prose_tsv @@ p.tsq
    OR a.code_tsv  @@ p.tsq
    OR a.error_fingerprint = p.fingerprint
    OR similarity(a.error_signature, p.fragment) > 0.3
    OR a.title % p.fragment)
  -- The read rules are applied here; scope/classification filters layered on
ORDER BY score DESC
LIMIT 20 OFFSET $4;
```

`ts_headline` supplies the highlighted excerpt. Filter state is URL-encoded so any search is shareable as a link.

**The excerpt is text, and it is sent as text.** `ts_headline` marks the words that matched with a pair of markers. Those markers are private-use characters rather than `<mark>` tags, and they are stripped out of the source text before the search runs, so an author cannot write one. The API splits the headline on them and returns **segments**: pieces of text and a flag saying which pieces matched. The client renders the pieces as text nodes.

The reason is that an excerpt is an author's own words, shown in somebody else's browser. An article body is attacker-controlled by any signed-in developer, and the excerpt is taken from that body, so an excerpt that is treated as markup is a script running with the reader's session. There is no markup anywhere in the path now, so there is nothing for an author to escape from. See `backend/src/modules/search/excerpt.ts`.

### 5.6 Search UX

- Home is a single large input, autofocused.
- Pasting a stack trace switches the UI to "exact match" mode and surfaces fingerprint matches first.
- Result cards show: title, highlighted symptom snippet, client/project badges, technology tags, classification badge, **fix success rate** (e.g. "✓ 12 of 15 developers confirmed"), and last-updated date.
- Filter sidebar with live facet counts: Technology, Category, Error code, Environment, Layer, Client, Project.
- **Zero results** → "No match yet" plus a *Create article* CTA that prefills the pasted error, and a list of other zero-result searches ("others also searched this").
- One-tap **Worked / Didn't work / Different cause** directly from the result list.

### 5.7 Duplicate detection

While the author types, the editor runs a live check against `title` (trigram) and `error_signature` (fingerprint), and surfaces "possible duplicate" matches with a diff view. This is what keeps the KB from fragmenting into near-identical articles.

### 5.8 Related articles

Every article carries a list of the other articles about the same failure, at the bottom of the page. It is the compounding the knowledge base is for: the same error turns up in one project and then in another, and the second reader should find the first answer without searching for it again.

The list is found by the same signals the search uses, so an article that a search would have found is an article that is listed here:

| Signal | Mechanism | What it means |
|---|---|---|
| Exact fingerprint | `error_fingerprint = $n` | The same error, verbatim |
| Error fragment | `pg_trgm` similarity against the generated `error_fragment` | The same error seen from another project: the line that says what went wrong is the same, but the frames name a different class |
| Title | `pg_trgm` similarity against the title | The same problem in different words |

The error fragment is the unit the fingerprint cannot cover. Two projects that hit the same null claim in different services have the same error and different fingerprints, because the frames name a different class.

The list is not filtered by client. Visibility is decided by the read policy, so a reader is shown what they may see and not only what their own project wrote. Each entry says why it is there, because "related" on its own tells the reader nothing about whether it is their error.

A reader who arrived by a share link is given no list at all. The link opens one article, and the list under it is a way into others, so the API answers it with an empty list and the page does not ask for it. Nothing is lost to that reader: every article on the list is one they may open themselves if their own access allows it, and the link is not what gives them access to those.

The list carries no `secret` article for anybody but a curator, the author included. The search and the duplicate check keep the author, because an author has to be able to find what they wrote; a related list has no such need, and a title is enough to make the discovery worth refusing.

---

## 6. Artifacts

Two channels. Prose and code live in the article; bulky or external files hang off it.

### 6.1 Inline code blocks

Markdown fenced blocks in the body, parsed on save into `article_code_blocks` rows. This enables per-block copy buttons, language detection, independent search, and content hashing.

Rendering reads the structured rows rather than parsing markdown at read time.

### 6.2 Attachments

Direct-to-storage upload so file bytes never transit the API:

```
1. POST /api/attachments/upload-intent   {filename, mime_type, size_bytes}
   → validates type allowlist and size cap
   → creates attachment row (status='pending')
   → returns { attachmentId, uploadUrl, headers }

2. Browser → GCS  PUT (direct, via signed URL)

3. POST /api/attachments/:id/complete
   → server verifies object size/checksum
   → status='ready', text extracted where applicable, secret scan runs
```

| Concern | Decision |
|---|---|
| Access | Bucket is private. Signed URLs are issued per request **after** an authorization check |
| Key layout | `clients/{clientId}/articles/{articleId}/{uuid}-{sanitizedFilename}`: tenant separation lives in the key prefix, enforceable by bucket policy |
| Size cap | 25 MB per file, 5 files per article (configurable) |
| Type allowlist | `text/plain`, `text/x-diff`, `text/x-patch`, `image/png`, `image/jpeg`, `application/pdf`, `application/zip` |
| Expiry | Signed GET URLs, ~5 minutes |
| Text extraction | `.log` / `.txt` / `.diff` → `extracted_text`, folded into `code_tsv` so pasted logs are searchable |
| Scanning | **Secret scanner** (gitleaks/trufflehog patterns) runs on upload. Credential leakage in logs is a far likelier risk than malware in this system, so secret scanning is prioritized over antivirus |

### 6.3 No git integration, and the trade it implies

Git provider integration is out of scope. Articles are self-contained snapshots of the state at fix time.

The cost: code snippets drift from the client repository with no automated detection. The mitigation is `version_scope`, which records what the fix was verified against:

```
version_scope: "Spring Boot 3.2.x, Hibernate 6.4, Postgres 15"
```

It is a list, and it is **stored comma separated**: that is what a person types into a text field, and it is what they expect to find in the box when they come back to change it. It is **read with a middle dot**, because the scope sits in a line of metadata set small and a row of commas is hard to read there. The API normalises every write, so the stored list is in one shape however it was typed, and the two forms are produced from that one list.

Combined with `updated_at`, this produces a lightweight staleness hint: *"This article has not been updated in 14 months and references a version your project has moved past."* It also gives clients something actionable when a fix stops applying.

This is a deliberate, documented trade, appropriate for a v1 with a small team, and the thing to revisit if snippet drift becomes the top complaint.

---

## 7. Data classification

Classification is a first-class, explicit field. It is a **handling** label, not an audience: who may read a published article is decided by its client and the reader's grants, and the classification decides how the content is surfaced.

| Value | Meaning |
|---|---|
| `general_knowledge` | Technology facts with no client specifics |
| `client_internal` | The client's stack, versions, and generic fixes |
| `client_confidential` | Client code, internal hostnames, schema details, business logic |
| `secret` | Credentials, tokens, PII, customer data |

**What the classification still does**, now that visibility follows the grants:

- `client_confidential` and `secret` articles have their **excerpt redacted** wherever they are listed: a search result, a browse row, a duplicate candidate. The title stays, so the article is still findable; the symptom text is the part that would end up in a screenshot of a result page.
- A `secret` article is **discovered** only by a curator (an admin or an editor) and by its own author. It does not turn up in a search result, a Browse row, a duplicate candidate or an article list for anybody else. It stays reachable by its id or its slug, by a reader who has access to its client.
- A `secret` article can be **shared by link**. Its author, an editor or an administrator creates a link for one article (migration `032_article_share_links`), and any signed-in colleague who holds the link can open that article whatever their access to its client. The link opens that one article and nothing else, it does not make the article discoverable, it works only while the article is published or outdated, and it can be revoked. The token travels in the `X-Share-Token` header, and the server keeps only its SHA-256, so a link is shown once and a lost link is replaced rather than recovered.
- A `secret` article's body (symptom, cause, fix, code blocks) comes back blank until it is revealed. That is true of the author, of the curator and of the holder of a link: finding a secret article is not reading one.
- Revealing masked content is written to `audit_log`, and a reveal through a link records which link it came through. Creating a link and revoking one are recorded too.

So the classification protects against **accidental** exposure (a snippet in a search result, a dashboard screenshot, an export) rather than restricting who can read.

The four values are a ladder, and each rung does something:

| | Excerpt in lists | Body | Discovered by |
|---|---|---|---|
| `general_knowledge` | shown | shown | everybody |
| `client_internal` | shown | shown | everybody |
| `client_confidential` | **redacted** | shown | everybody |
| `secret` | **redacted** | **withheld until revealed** | **a curator, or its author** |

### Behaviour by classification

| Behaviour | Rule |
|---|---|
| Default value | Derived from attribution: no client → `general_knowledge`; with a client → `client_internal`. Authors may escalate; **de-escalation requires the `editor` or `admin` role**, and the editor does not offer the options below the article's own classification to anybody else |
| Secret scanner | Flags credentials or PII in the **body**, the **code blocks** and the **attachments** → auto-escalates to `secret`. The body is scanned on every write (the code blocks are extracted out of the fix, so scanning the fix scans them) and the escalation is recorded in the audit log |
| Excerpts | `client_confidential` and `secret` excerpts are redacted in every summary: a result list, a browse row, a duplicate candidate. The title is left, so the article stays findable |
| Body | `secret` content is masked: the body, and the code blocks extracted from it, come back blank until the article is revealed |
| Discovery | A `secret` article is listed only for a curator (an admin or an editor) and for its own author. For everybody else it is absent from the search results, the Browse tree and its counts, the duplicate candidates and the article list, and is reachable only by its id or its slug. The related articles are narrower still: a `secret` article is in that list for a curator and for nobody else, its author included, because the list is a way into more of the knowledge base than the reader was shown |
| Share link | The author, an editor or an admin may create a link that opens one `secret` article to any signed-in colleague who holds it, whatever their access to its client. The link opens that article only, does not make it discoverable, works only while the article is published or outdated, and is revocable. The body is still withheld until the reader reveals it, and the list of related articles is not given to a reader who arrived by a link |
| Revoking a link | The link stops working: the next request carrying it is refused, and it leaves the list of links. It does **not** take away an access the reader already had. A colleague who already holds a grant on the article's client can open the article with or without the link, and content they have already read cannot be taken back |
| Attachments | Inherit the article's classification. A `secret` attachment requires an explicit, audited "reveal" to download |
| Audit | Every reveal of `secret` content is written to `audit_log` |
| Export / bulk | `secret` excluded from any export or bulk operation |
| UI | Colour-coded badge on every article and every search result card |

### Output encoding

An article body is written by one developer and shown in another
developer's browser. It is therefore untrusted input, and it is rendered
as text everywhere it appears: the excerpt, the symptom, the cause and
the fix all reach the page as text nodes.

The one place where this needed care was the highlighted excerpt, which
the database produced with the matched words wrapped in markers. The
markers are private-use characters rather than `<mark>` tags, and they
are stripped out of the source text before the search runs, so an author
cannot write one. The API splits the headline on them and returns
segments, and the client renders the segments as text.

The rule behind it: **the API sends data, not markup.** A string that
crosses the wire carrying tags is a string some client will eventually
read as tags, and the client that does so is the one that runs the
author's script. `dangerouslySetInnerHTML` does not appear anywhere in
the web app.

### Retention

| Classification | Retention |
|---|---|
| `general_knowledge` | Indefinite |
| `client_internal` | 3 years |
| `client_confidential` | 3 years |
| `secret` | 1 year, then auto-purge with an audit record |

Auto-purge and client-offboarding deletion are Phase 4 deliverables, but the classification column is designed for them now.

---

## 8. Tag taxonomy

**Curated technology tags (admin-seeded) + free-form tags + auto-extracted error codes.**

| Kind | Purpose | Examples | Set by |
|---|---|---|---|
| `technology` | Language, framework, library, platform | java, python, spring-boot, react, postgresql, redis, docker, kubernetes | Author, curated list |
| `category` | Kind of problem: enables "browse by problem type" | configuration, build-failure, deployment, connectivity, performance, dependency-conflict, permissions, data-loss, security, ui-rendering | Author, curated list |
| `error_code` | Specific exception / error class | NPE, SQLStateException, ECONNREFUSED, ORA-12154, 502 Bad Gateway | **Auto-extracted** |
| `environment` | Where it happened | dev, staging, production, ci | Author, curated list |
| `layer` | Where in the stack | frontend, backend, database, infra, ci-cd | Author, curated list |
| `freeform` | One-off tags | project-specific jargon, internal codenames | Author, freely created |

### Rules

**Client and project are not tags.** They are relational fields with foreign keys, because they must be joined and access-controlled. Tags are for filter dimensions only.

**Curated tags are canonical; free-form tags are not.** To prevent near-duplicate drift while keeping authoring friction low:

1. When an author creates a free-form tag, a trigram similarity check runs against canonical tags.
2. Above ~85% similarity, the UI **suggests the canonical tag** instead of creating a duplicate.
3. Curated tags carry aliases: `springboot`, `spring boot`, `sb` all resolve to `spring-boot`. A merge leaves the old name pointing at the tag it was folded into, recorded as a slug so that it survives the deletion of the tag row.

**The taxonomy is seeded from real client stacks**, not a generic list, or it will not be used.

### Auto-extracted error codes

1. The developer pastes a stack trace into the editor.
2. `POST /api/tags/detect` returns detected tags.
3. The UI presents chips: `+ NullPointerException`, `+ org.springframework.boot`, `+ SQLSTATE[42P01]`.
4. The author accepts or dismisses each. Accepted tags persist with `source='auto_extracted'`.

Detection patterns to cover: Java `…Exception`, .NET `System.…Exception`, Python `KeyError`/`ValueError`, Node `TypeError`, Go `panic:`, HTTP status codes, `ORA-*`, `SQLSTATE[…]`, and connection errors (`ECONNREFUSED`, `ETIMEDOUT`).

The `source` column distinguishes machine-derived tags (high trust: nobody mistypes `NullPointerException`) from hand-typed ones. Search may weight auto-extracted tags higher, and the UI badges them.

### Cleanup

Because free-form tags exist, the admin console needs a **near-duplicate tags view** with a merge action that rewrites `article_tags`. That is the mechanism for controlling taxonomy rot: a tool, not a promise that it will not happen.

The view offers two answers, and both are decisions. **Merging** is the one that changes something: the articles under the free-form tag move to the curated one. **Ignoring** is the other: the pair is not a duplicate ("Data migration" and "Migration" are 67% alike by trigram and nothing else) and the decision is recorded so that the next curator is not asked the same question. The ignored pairs are listed underneath, with a way to take the decision back: an ignore that cannot be undone is a decision nobody can revisit.

The record is a *pair* and not a tag. A free-form tag can resemble one curated tag and be nothing like another, and ignoring one of them says nothing about the other.

### Deleting a tag

A tag is not content. Deleting one leaves every article in place and only removes the tag from them: the links cascade with the row, the articles do not.

One case is refused: a **canonical** tag that articles are actually filed under. Removing it would quietly un-file those articles and leave a curated filter dimension pointing at nothing. Merging is the better answer there: it moves the articles to the right tag rather than dropping them out of the taxonomy, so the API says so rather than refusing in the abstract.

A free-form tag is safe to delete whatever it is attached to: it was never curated, so nothing is lost but a stray label. The console confirms with the article count either way, and the deletion is recorded in the audit log with the tag's slug and display name, because once the row is gone, the id alone does not say what was removed.

---

## 9. Architecture

### Production topology (GCP)

```
                     Corporate network ──▶ VPN / Interconnect (path TBD)
                                  │
                    ┌─────────────┴─────────────┐
                    │      VPC (private subnet)   │
                    │  ┌───────────────────────┐  │
                    │  │   Cloud Run (region)   │  │  internal ingress
                    │  │  ├─ api   (NestJS)    │  │
                    │  │  ├─ web   (React SPA)  │  │
                    │  │  └─ kc    (Keycloak)   │  │  min instances = 1
                    │  └───────┬───────────────┘  │
                    │          │                   │
                    │   Private Service Connect   │
                    │          │                   │
                    │  ┌───────▼────────┐  ┌──────▼───────┐  ┌──────────────┐
                    │  │ Cloud SQL      │  │ GCS          │  │ Secret Mgr   │
                    │  │ PostgreSQL 16  │  │ (attachments)│  │ + Cloud KMS  │
                    │  │ (HA)           │  │ signed URLs  │  │              │
                    │  └────────────────┘  └──────────────┘  └──────────────┘
                    │
                    │  Artifact Registry · Cloud Monitoring / Logging / Trace
```

| Need | Service | Notes |
|---|---|---|
| Compute | Cloud Run | Scale-to-zero suits an internal tool. `min instances = 1` during business hours to keep search warm. Keycloak is stateful and must not scale to zero |
| Database | Cloud SQL for PostgreSQL 16 | Regional HA, Private Service Connect. `pg_trgm` is in the Cloud SQL extension allowlist: no blocker for the search design |
| Object storage | Google Cloud Storage | Uniform bucket-level access, versioning, soft delete, optional CMEK |
| Secrets | Secret Manager | DB passwords, Keycloak client secret, service-account bindings |
| CI/CD | GitHub Actions + Workload Identity Federation | No service-account JSON keys in CI. A workflow that builds, typechecks, tests and audits runs on every push; see `.github/workflows/ci.yml` |
| IaC | Terraform (google provider) | De-facto standard for GCP; Pulumi is the alternative |
| Monitoring | Cloud Monitoring / Logging / Trace | Search latency, zero-result rate, job failures, alerting |

**What is in place now, and what is the deployment step.** The application
writes structured JSON to stdout with a request id on every line, a record
of every request and every security event, and a redaction list applied by
the logger itself. The service exposes `/api/health`, `/api/health/ready`
and `/api/metrics`. Under Docker, the runtime collects the output and
rotates it. What is not in place is the collector: shipping the stdout to
Cloud Logging is a deployment step, and it is the step that turns these
records into alerts. See [LOGGING.md](LOGGING.md) for what each record
means and what an alert should watch for.

**Production network path is deliberately undecided.** The Terraform skeleton keeps the ingress mode and network attachment configurable so either a private VPN-only deployment or an externally-reachable deployment with IAM is a configuration change, not a rewrite.

### Local development topology (docker compose)

```
┌──────────────┐  ┌───────────┐  ┌──────────┐  ┌─────────────┐
│ web (Vite)   │  │ api       │  │ Postgres │  │ Keycloak   │
│ :5173        │─▶│ :3000     │─▶│ :5432    │◀─│ :8080       │
└──────────────┘  └───────────┘  └──────────┘  └─────────────┘
                                   ┌──────────┐
                                   │ MinIO    │  S3-compatible for local
                                   │ :9000    │  attachment testing
                                   └──────────┘
```

MinIO stands in for GCS locally; the storage layer sits behind an interface so the two are interchangeable.

### Authentication flow

The SPA signs in with the authorization-code + PKCE flow and holds an
access token. The API is an OAuth2 **resource server** for the application
routes: it never issues tokens for them and never holds a client secret.
The session itself is kept on the API side, in an HttpOnly cookie.

1. Browser hits the React SPA, which redirects to Keycloak (`dev-realm` realm).
2. Keycloak authenticates the user: **Google Workspace is federated as an OIDC identity provider**, so corporate accounts and their MFA are used. Keycloak owns roles and client groups; Google owns authentication.
3. Keycloak redirects back to `/login` with an authorization code.
4. The SPA validates the `state` parameter against `sessionStorage` (CSRF
   protection), then sends the code and the PKCE verifier to
   `POST /api/auth/session`.
5. The API exchanges them at Keycloak's token endpoint, puts the refresh
   token in an **HttpOnly cookie**, and answers with the access token
   alone.
6. The SPA holds the access token in a Zustand store **in memory only**,
   and sends `Authorization: Bearer <token>` on every API call.
7. The API verifies the token against Keycloak's JWKS, resolves the
   principal, and enforces roles from the token claims.

**The refresh token is never in the browser's reach.** It is in a cookie
that is `HttpOnly`, so no script in the origin can read it, and it is
scoped to `/api/auth`, so it is not even sent with the application
routes. The browser sends it on its own to the session routes, which
exchange it for a new access token. The SPA never sees a refresh token
and cannot leak one (IQZ-012).

A reload, and a second tab, need nothing else: the cookie is the
session, so the SPA asks the API for an access token at the start of the
app (`frontend/src/lib/session-bootstrap.tsx`) and carries on.

**The cookie is scoped.** `SameSite=Strict` keeps it away from a request
from another site, and the session routes check the `Origin` header as
well, so a cross-site page cannot use it. `SESSION_COOKIE_SAMESITE=none`
is only for a deployment where the SPA and the API are on different
sites, and it is not worth much without the origin check.

**Refresh tokens are rotated.** The realm is configured with
`revokeRefreshToken` and `refreshTokenMaxReuse: 0`, so every refresh issues
a new refresh token and revokes the old one: a refresh token that was copied
stops working at the first refresh. The API rotates the cookie with it.
Signing out revokes the refresh token at the revocation endpoint as well,
and ends the SSO session at Keycloak. The other tabs of the browser are
told about it over a `BroadcastChannel`
(`frontend/src/lib/sign-out-bus.ts`), because an access token that is
already in hand stays good until it expires.

**Token validation on the API side** goes beyond signature and expiry:

- **RS256 is pinned**: closes the alg-confusion bypass where a realm
  misconfigured to roll over to a symmetric key would otherwise be accepted.
- **The issuer is checked**: a token minted by a different realm on the same
  Keycloak instance is rejected.
- **The audience is checked**: without it, a token minted for any other
  client in the realm (including a service-account token) would pass, because
  the signature is equally valid.

**On the client side**, concurrent refreshes are coalesced behind a single
promise, so a burst of 401s turns into exactly one request. The cookie is
rotated on every refresh, so two refreshes at once would race, and one of
them would be refused for using a token that had already been used.

**Roles** are Keycloak **client** roles on `iqz-kb-web` (`admin`, `editor`,
`developer`, `viewer`), surfaced in the access token under
`resource_access['iqz-kb-web'].roles`. The realm is shared with other
applications, so an unqualified role name like `admin` would be ambiguous
there: a client role is namespaced. Realm roles are read only as a fallback,
for a realm configured that way; see §3.

**Client access** comes from Keycloak groups mapped onto
`user_client_access`, reconciled on every token resolution so a revoked group
revokes access without a re-login.

**Database roles.** The application runs on the PostgreSQL superuser, with one
connection (`DATABASE_URL`), and the read rules are in the application, so the
database has nothing to refuse and nothing to say:

| Role | Used for | Grants |
|---|---|---|
| `postgres` | The application at runtime, and the migrations. | Everything |

A superuser connection gives the application the whole database: every row,
every table, and the schema. That is a deliberate choice for a local setup, and
a deployment that wants the database to be able to refuse a query points
`DATABASE_URL` at a limited account instead. Nothing else changes: the rules
are in the query, so they hold whichever role the application connects as.

The roles `iqz_app` and `iqz_identity` are gone. Migration
`3_drop_the_unused_roles` takes their privileges away and drops them: they
were left over from when the application ran on one and the sign-in path on
the other, and a left-over role that can log in and holds a grant on every
table is a way in that nobody is watching.

There is no Row Level Security (migration `2_remove_row_level_security`). The
read rules are in the application, so the grant is all the database says about
what a connection may do, and it says the application may read and write the
tables.

The application role is the right one, and it is not the only thing that
holds. The read rules are in the application
(`backend/src/db/visibility.ts`), so a deployment that connects as a
different role still enforces them: the grant says what the connection may
do, and the rules say what it may see.

---

## 10. Repository layout

```
iqz-kb/
├─ apps/
│  ├─ api/                    NestJS
│  │  └─ src/
│  │     ├─ modules/
│  │     │  ├─ auth/          OIDC callback, session, guard
│  │     │  ├─ clients/       clients + projects CRUD
│  │     │  ├─ articles/      CRUD, revisions, publish, classification
│  │     │  ├─ code-blocks/   fenced-block parsing, structuring
│  │     │  ├─ attachments/   signed upload, extraction, secret scan
│  │     │  ├─ search/        query classification, retrieval, ranking
│  │     │  ├─ tags/          taxonomy, detection, merge
│  │     │  ├─ feedback/      verifications, comments, bookmarks
│  │     │  ├─ analytics/     the dashboard: unmet demand, coverage, summary, series
│  │     │  ├─ browse/        the client → project → articles tree
│  │     │  └─ admin/         users, access grants, audit log
│  │     ├─ db/               Prisma setup, the read rules
│  │     └─ common/           guards, decorators, filters, errors
│  └─ web/                    React + Vite
│     └─ src/
│        ├─ pages/            Search, Article, Editor, Browse, Admin
│        ├─ components/       ArticleCard, CodeBlock, FilterSidebar, …
│        ├─ lib/              api client, query hooks, auth context
│        └─ markdown/         renderer, highlighter, copy button
├─ packages/
│  └─ shared/                 Zod schemas, API types, error codes, permissions
├─ infra/
│  ├─ docker/                 docker-compose for local dev
│  └─ terraform/              GCP IaC (envs: dev, prod)
└─ docs/
   ├─ ARCHITECTURE.md         this document
   └─ adr/                    architecture decision records
```

The layer boundaries this implies are described in §15.

---

## 11. API surface (v1)

```
# Auth
GET    /api/auth/me                   profile + roles + client grants

# Clients & projects
GET    /api/clients
GET    /api/clients/:id
POST   /api/clients
PATCH  /api/clients/:id
DELETE /api/clients/:id                 refused while it still has articles
GET    /api/clients/projects
GET    /api/clients/:id/projects
GET    /api/clients/projects/:id
POST   /api/clients/projects
PATCH  /api/clients/projects/:id
DELETE /api/clients/projects/:id        refused while it still has articles

# Search
GET    /api/search?q=&clientId=&projectId=&tags=&status=&classification=&page=
                                    status is published or outdated; without it, both
                                    classification is general_knowledge, client_internal or
                                    client_confidential; a curator may also name secret

# Browse
GET    /api/browse                    the clients, the projects, the counts
GET    /api/browse/articles?clientId=&projectId=&limit=&offset=
                                      one group of articles, a page at a time

# Articles
GET    /api/articles                   ?status=&clientId=&projectId=&limit=&offset=
GET    /api/articles/:idOrSlug         ?reveal=true unmasks a secret article, audited
                                    X-Share-Token: <token> opens a shared secret article
GET    /api/articles/:id/share-links    the links that still work, author or curator
POST   /api/articles/:id/share-links    creates one; the token is in this answer only
DELETE /api/articles/:id/share-links/:linkId   revokes one
POST   /api/articles
PATCH  /api/articles/:id
DELETE /api/articles/:id
GET    /api/articles/:id/revisions
GET    /api/articles/:idOrSlug/related  the other articles about the same failure
POST   /api/articles/:id/view           counts a reader arriving
POST   /api/articles/:id/publish
POST   /api/articles/:id/outdated
POST   /api/articles/:id/current        puts an outdated article back in circulation
POST   /api/articles/:id/archive
POST   /api/articles/:id/restore        puts an archived article back in circulation
POST   /api/articles/duplicate-check

# Attachments
POST   /api/attachments/upload-intent
POST   /api/attachments/:id/complete
POST   /api/attachments/:id/extracted-text
GET    /api/attachments/:id/download    ?reveal=true for a secret attachment, audited
DELETE /api/attachments/:id

# Feedback
POST   /api/articles/:id/verifications   a note is required unless the fix worked
GET    /api/articles/:id/verifications
POST   /api/articles/:id/comments
GET    /api/articles/:id/comments
POST   /api/articles/:id/bookmark
DELETE /api/articles/:id/bookmark
GET    /api/me/bookmarks
POST   /api/articles/:id/click

# Tags
GET    /api/tags
GET    /api/tags/near-duplicates      free-form tags that resemble a curated one
GET    /api/tags/near-duplicates/ignored   the pairs a curator decided are not duplicates
GET    /api/tags/:id
POST   /api/tags
POST   /api/tags/detect               auto-extract tags from pasted text
POST   /api/tags/merge                admin: merge tag → canonical
POST   /api/tags/near-duplicates/ignore  admin: leave a near-duplicate pair alone
DELETE /api/tags/near-duplicates/ignore  admin: take that decision back
PATCH  /api/tags/:id                  admin: rename, reclassify
POST   /api/tags/:id/promote          admin: free-form → curated
DELETE /api/tags/:id                  admin: delete a tag

# Analytics
GET    /api/dashboard/summary           the numbers at the top of the dashboard
GET    /api/dashboard/timeseries         one point per bucket
GET    /api/dashboard/readership         the articles people read
GET    /api/dashboard/contributors       who published the most articles
GET    /api/dashboard/article-health     the articles that need looking at
GET    /api/dashboard/unmet-demand
GET    /api/dashboard/coverage
GET    /api/me/searches

# Admin: admin only
GET    /api/admin/users
GET    /api/admin/users/:id
PATCH  /api/admin/users/:id           role pin, activation, rename
GET    /api/admin/clients             every client, retired ones included
GET    /api/admin/client-access
POST   /api/admin/client-access       grant a client to a user
DELETE /api/admin/client-access       revoke a manual grant
GET    /api/admin/audit-log
```

**There are no login, callback or logout endpoints.** The SPA performs the
authorization-code + PKCE exchange against Keycloak itself, so the API only
ever verifies tokens the SPA already holds. `GET /api/auth/me` is the whole
of the auth surface.

**A reveal is a query parameter, not a route.** `GET /api/articles/:idOrSlug`
takes `?reveal=true`; there is no `POST /api/articles/:id/reveal`. The
reason is that the reveal is a *read* of the same resource with the masking
turned off, and a read that changes a flag is best expressed as a read. It
is still audited: see §7.

**The duplicate check is not per-article.** `POST /api/articles/duplicate-check`
takes the title and error signature of the article *being written*, and
returns the candidates for it. It is about the thing being written, not
about an existing article.

**Code blocks are not parsed on request.** They are extracted from the fix
when the article is written, so there is no parse endpoint; `GET
/api/articles/:idOrSlug` returns them with the article.

**Route ordering is a constraint, not an accident.** `/api/clients/projects`
and `/api/clients/:id` are both two segments long, and routes are matched in
the order they are registered. The literal one has to be registered first,
or `/api/clients/projects` is read as a client whose id is the word
"projects", and the project list disappears behind a 404. The
controllers are mounted in that order in `ClientsModule`, and the
end-to-end script asserts the project list is still a list, so a future
reorder fails loudly rather than silently.

The same shape appears in the tags module, where `/api/tags/near-duplicates`
has to beat `/api/tags/:id`.

### 11.1 The admin surface

Every resource the admin console can reach, and what it can do with it.

| Resource | Read | Create | Update | Delete |
|---|---|---|---|---|
| Clients | ✓ | ✓ | ✓ rename, retire, restore | ✓ (only while it has nothing attached) |
| Projects | ✓ | ✓ | ✓ | ✓ (only while it has nothing attached) |
| Tags | ✓ | ✓ | ✓ rename, reclassify, promote, merge | ✓ (a curated tag in use is refused) |
| Users | ✓ | n/a | ✓ role pin, activation, rename | deactivate |
| Client access | ✓ | ✓ grant | n/a | ✓ revoke |
| Audit log | ✓ | n/a | n/a | n/a |

Reading a client or a project is a curator's: an editor sees the whole catalogue and may look at the projects under a client. Writing one is the administrator's, and the routes are `admin` only, so the console hides the pencil and the bin from an editor rather than showing them and refusing. The tags are the editor's as well as the administrator's, and the users, the grants and the audit log are the administrator's alone.

The client access of a curator is not on the list either, because there is none to give. A curator reads every client and project whatever the grants say, so a grant for one is a row that changes nothing: the console says so instead of offering a plus against each client, and the API refuses one with a 400 that says the role is what has to change. The grants decide what a developer and a viewer may read.

Each resource is readable both as a list and as a single item: `GET
/api/tags/:id`, `GET /api/clients/:id`, `GET /api/clients/projects/:id`,
`GET /api/admin/users/:id`, and the single-item response has the same
shape as the list entry, so a caller that understands one understands the
other.

Two of those cells are marked `n/a` on purpose, and the reason is in the
schema rather than in a policy:

**Users cannot be created here.** A person reaches the system by signing
in through the identity provider, and the auth service provisions the row
on first sight of them. An admin console that could mint a user would be
minting a user the identity provider has never heard of.

**Users cannot be hard-deleted.** `articles.author_id`,
`attachments.uploader_id` and `article_revisions.edited_by` all reference
`users(id)` **without** `ON DELETE CASCADE`, deliberately, because an
article must not disappear because its author did. Deleting a user who has
written anything therefore fails the foreign key. Deactivation is the
delete: it ends their access, it is reversible, and it leaves the articles
and the audit trail intact.

Two more are marked `n/a` for a different reason:

**The audit log is append-only.** Nothing in the codebase updates or
deletes a row of it, and the database refuses to: a trigger rejects an
`UPDATE` or a `DELETE`, and the only exception is the retention sweep,
which says it is a sweep by setting a flag in the transaction it runs in
(migration `4_the_audit_log_is_append_only_again`). The exemption used to be
by role, and the application moved to the role that owned the schema, so
the exemption became the application and the log was not append-only
against it. That property is the whole point (an audit log that can be
edited is not evidence of anything), so the console offers no button that
would do it, and neither does the database.

**A client-access grant has nothing to update.** It is set membership: a
grant is either present or not. Granting and revoking are the only two
states, and they are the two operations.

### 11.2 The dashboard

The dashboard is the page that grew out of the unmet-demand list. It is
one route, `/dashboard`, and its panels describe the knowledge base:
what has been written, whether the searches are landing, whether the
fixes hold up, what people read, and where the gaps are.

**A curator sees all of it and a reader sees the part their grants
reach.** The aggregates are scoped, so the same panels answer both
questions, and the heading says which of the two the reader is looking
at.

**A reader does not get the panels that measure other people's work.**
The scoping says which rows a panel counts; it does not say that every
panel belongs on every page. A viewer may not publish, may not give a
verdict and may not touch the taxonomy, so the leaderboard of
publishers, the tally of verdicts, the count of articles nobody has
verified, the throughput of the writing and the queue of articles
needing attention are measurements of somebody else's work and are not
on a reader's dashboard. What a reader gets is the corpus they can
see, what people are reading in it, and their own searching. A
contributor, who does that work, gets all of it. The tag coverage is
the one panel with a rule of its own: it counts the articles the
caller may see, so it describes the same corpus as the rest of the
page, and it is for the people who file articles under tags.

**The work queue keeps a page of its own.** The unmet-demand list is a
list a person works through, and it is not the same thing as a page of
measurements: it stays at `/unmet`, and the dashboard does not carry it.
The two read from the same table and the same rules, and they answer
different questions.

**The dashboard is the front door.** `/` is the dashboard, so a reader
who signs in lands on it, and so does a reader who opens the app's
address. Search moved to `/search`: it is the thing a reader reaches for
once they know what they are looking for, and the `/` key takes them
there from anywhere. The old `/dashboard` address is a redirect rather
than a dead end.

**The contributors list counts the published articles, by the
publisher, over the window.** An article that was published and then
marked as out of date still counts, because the person who published it
put it into circulation, and a draft does not count because nobody has
seen it yet. The person counted is the one the article says published
it, which is not always the one who wrote it: an editor may publish
somebody else's draft.

The list follows the same window and the same bucket as the series,
and the counts of each person line up with the buckets of that window,
so the panel answers who published the most and when they did it.

**Every figure carries the read rules.** The aggregates are written as
raw SQL and the rules are in the statement rather than in a policy,
because a connection that bypasses the policies - a superuser, or a
role with `BYPASSRLS` - would otherwise hand a signed-in developer the
counts of articles they may not read. The articles are scoped by
`articleScopeSql` and the secret clause; the searches are scoped by the
rule the unmet-demand query already states, which is that an
administrator sees every row and everybody else sees their own, because
a raw query is usually a stack trace.

**An editor is not an administrator.** The rule that lets an
administrator read other people's searches is a rule about raw text and
it is not widened to a second role without a reason. An editor sees
every article and their own searches, and the response says which of
the two it is.

**A window travels with every number.** "14 articles written" is a fact
about a fortnight and not about the knowledge base, so the window is a
parameter of the route and a field of the response. The bucket is
derived from the window when the caller does not name one: days for a
window of days, months for a window of a year.

**A bucket with nothing in it is a bucket with a zero in it.** The
series are built from the window rather than from the rows that happen
to be in it, so a day with no searches is a day marked zero and not a
day that is missing.

**The chart says where the data stops.** The search rows are swept on
a retention window of ninety days, so a twelve month series has no
searches in its earlier part. The response carries the moment the
search data begins, and the line is broken there rather than drawn
across the months before it: a line of zeroes would read as nobody
searching.

**The charts are hand-rolled SVG.** There is no chart library, and the
series colours are four steps chosen against the card surface and
checked for colour separation in both themes. Every chart ships a table
view, because three of the four colours sit below three-to-one against
white and the meaning may not rest on the colour alone.

---

## 12. Non-functional requirements

| Area | Target |
|---|---|
| Search latency | p95 < 200 ms for a query returning 20 results |
| Search correctness | Zero index lag by construction (`GENERATED` columns) |
| Availability | Single-region, HA Cloud SQL, Cloud Run multi-replica during business hours |
| Scale envelope | <50 developers, <10k articles, <100 concurrent users |
| Backups | Cloud SQL PITR + automated backups; GCS object versioning |
| Auditing | Every publish, edit, delete, classification change, and `secret` reveal |
| Logging | Structured JSON logs to stdout, collected by the runtime; every request, every security event, and every refusal; search queries traced and scrubbed. See [LOGGING.md](LOGGING.md) |
| Accessibility | Keyboard-navigable search and editor; WCAG AA colour contrast on classification badges |
| Data export | No bulk export of `secret`-classified content, ever |

---

## 13. Delivery phases

| Phase | Deliverable | Gate |
|---|---|---|
| **0** | Monorepo, local docker-compose (Postgres + Keycloak + MinIO), CI, migrations, Terraform skeleton, this document | App runs locally; Keycloak login works end to end |
| **1** | Clients/projects/tags CRUD, article CRUD + markdown editor, classification model and rules, RBAC + the read rules | Can write, classify, publish, and read articles under access control |
| **2** | **Search core**: query classification, fingerprinting, tsvector + trigram retrieval, ranking, faceted filters, search UX, duplicate detection | **The product works** |
| **3** | Structured code blocks, attachments (signed upload, extraction, secret scan), verifications, comments, bookmarks, unmet-demand dashboard, admin tag merge | The flywheel |
| **4** | Browse trees, admin console, revisions + audit log, retention and client-offboarding purge, GCP production deploy | Ship |

**Phase 2 is the milestone that matters.** Phases 1 and 3 are table stakes around it.

**Recommended practice:** build a thin vertical slice of Phase 2 early (before Phase 1 is fully complete) and validate search relevance against real stack traces from the team. Search quality is the one thing in this system that is genuinely hard to get right without real data, and it is the part a thin slice can validate cheaply.

---

## 14. Open items and deferred decisions

### Carried forward (do not block Phase 0 or 1)

| Item | Owner | Notes |
|---|---|---|
| Contract-level constraints on where client code may be stored | Legal / account managers | Adding IQZ KB may make it a new system where client code lives. Not a technical question |
| Which clients' code is permitted in the KB at all | Account managers | Starts permissive, tightened per client as needed |
| Retention policy sign-off | Legal | §7 proposes defaults; they need ratification |
| Production network path | Infrastructure | Decided at deploy time; Terraform left configurable |
| Cloud region | Infrastructure | Must satisfy the most restrictive client |
| Tag taxonomy ownership | Tech lead | Curated list needs a named maintainer, plus the Phase 3 merge tool |

### Explicitly deferred

| Item | Why deferred | Revisit when |
|---|---|---|
| AI features (semantic search, drafting, summarization) | No AI in v1 by decision. Also the easiest defensible position under client contracts with AI clauses | Search relevance becomes the top complaint |
| Client-facing portal | Changes the auth and scoping model materially | A client asks for it |
| Jira / Confluence importer | Lower effort than git sync, but still a new integration | Article entry friction is measured to be high |
| Git provider integration | Removed from scope. Snippet drift handled via `version_scope` | Snippet drift becomes the top complaint |
| Elasticsearch / OpenSearch | Postgres handles this scale comfortably | Article count or query complexity outgrows Postgres |

---

## 15. Engineering principles

The backend and the frontend are built to three principles. They are here
because they are not stylistic preferences: each one maps onto a way
this system in particular fails, and each one has a concrete rule behind
it that a reviewer can check.

| Principle | The rule it becomes here |
|---|---|
| **SRP**: single responsibility | One reason to change per class. A service that reads, writes, validates and formats has four reasons to change, and four chances to get one of them wrong. |
| **DRY**: don't repeat yourself | A rule, a vocabulary, a cache key or a lookup that is written down twice will be written down wrong once. The shared package and the key registry exist so that "twice" is not an option. |
| **SOLID**: in practice here | The L and the I: *Liskov* (a subtype must honour its parent's contract) so shared DTOs are widened rather than narrowed at the edges. *Interface segregation* and *dependency inversion*: a caller depends on the narrowest thing that gives it what it needs, not on the largest service that happens to contain it. |

### 15.1 The three layers

Everything in the system is one of these, and the layers may only depend
downwards.

```
backend/src/shared   frontend/src/shared
 types, vocabularies, permissions, ranking constants
       ▲                    ▲
       │                    │
   backend              frontend
```

**`src/shared` is the vocabulary.** A closed set of values (roles,
classifications, statuses, tag kinds, audit actions) is declared once
here, along with the functions that interpret them (`canCurate`,
`defaultClassification`, `roleAtLeast`, `slugify`, `plural`). Neither app
declares its own copy of a value the other app also knows about. When the
API and the SPA disagree about what `client_internal` is called, one of
them is wrong and the user sees it.

Each app holds its own copy of that vocabulary, in its own `src/shared`.
There is no package that both depend on: the two apps are separate
applications with separate manifests, separate lockfiles and separate
environments, and the copy inside each of them is part of that app's
source. The two copies are therefore changed together, in one commit,
and the tests on both sides are what notice a drift.

This is the single most load-bearing DRY rule in the system. The
permission helpers in particular are shared on purpose: the API enforces
them and the SPA uses them to decide what to *offer*. Two
implementations of "may this user curate the taxonomy?" would drift, and
the drift would show as a button that the API refuses.

### 15.2 Backend rules

Within a module, the layers are strict:

```
Controller  →  Service  →  Repository  →  Prisma
   HTTP         policy      rows
```

| Layer | Owns | Never does |
|---|---|---|
| **Controller** | HTTP: routing, DTO validation, guards | SQL, business rules |
| **Service** | Policy, orchestration, ordering of writes | SQL |
| **Repository** | Queries and rows | DTOs, policy, permissions |
| **Mapper** | Row → DTO, purely | Anything else |

Four consequences that are load-bearing in this codebase:

**A repository is the only place SQL is written.** Each table is owned by
exactly one data-access class: `ArticleRepository` for `articles`,
`BookmarkRepository` for `bookmarks`, `SearchAnalyticsRepository` for the
search analytics tables. The service above it owns the policy (an article
is addressed by a slug, and turning that into an id is the service's
business) and the repository owns the rows. The audit log is written
through one service (`AuditService`) so that the rule (*written as the
administrator, not as the acting user*) cannot drift between call sites,
and so that the action and entity vocabularies are typed rather than bare
strings.

Every module follows this now, and no service writes SQL. There is one
exception to *how* it is reached rather than to the rule itself: the auth
module reads and writes the user row through the **identity** connection,
because resolving a principal means reading that row before the application
knows who the user is, which the `users` policies deliberately block. That
path is `IdentityRepository`, and it is granted on the three identity
tables and nothing else.

**A service that needs one thing from another service depends on the
narrowest thing that gives it that.** The feedback services need to turn
a slug into an id; they depend on `ArticleResolverService`, which has one
method, rather than on `ArticlesService`, which has a dozen. This is also
what keeps the modules from needing circular imports.

**A closed set of values is a table, not a branch.** `RANKING_WEIGHTS`,
`AUDIT_ACTIONS`, `TAG_KINDS`, `ARTICLE_STATUSES` are data. A new status
is a new row, not a new `else if` in every component that renders one.

**A type that more than one class uses lives in its own file.** Two files
convention, per module:

| File | Holds | Used by |
|---|---|---|
| `*.dto.ts` | The validated classes the HTTP boundary speaks in | The controller, and the service behind it |
| `*.types.ts` | The domain types the module's classes share | Whoever needs them |

The DTO is the module's HTTP contract, so it is validated once at the
edge and the service receives *that* type, not a second, hand-written
interface describing the same fields. The two copies used to exist
separately, and they drifted: the editor sends `null` to clear an
article's attribution, and the service's interface said `null` while the
DTO said `string`. Unifying them made the mismatch impossible to write.

A type used by exactly one class stays in that class. A `CacheEntry`
that only the auth service holds is not a shared type and does not get a
file of its own.

**A second implementation, where one is plausible, gets an interface.**
`ObjectStorage` is an interface with an S3 implementation behind an
injection token, because the architecture already commits to swapping
MinIO for GCS. Where only one implementation is plausible, an interface
is ceremony and is not written.

### 15.3 Frontend rules

```
Page  →  Feature component  →  Hook  →  API module  →  HTTP client
 route      presentation       data       endpoint      transport
```

| Layer | Owns | Never does |
|---|---|---|
| **Page** | The route: reads the URL, decides what is shown | Fetching, formatting, policy |
| **Feature component** | One part of a screen | Fetching, policy |
| **Hook** (`lib/queries/`) | A query and its cache key | Rendering |
| **API module** (`lib/api/`) | The endpoints of one domain | Transport, tokens |
| **HTTP client** (`lib/http.ts`) | The bearer token, the one 401 retry | What a token is |

The session routes are the exception: they are not application routes.
`lib/session.ts` talks to them with its own client, because they are
authenticated by the cookie rather than by a bearer token, and a request
that carries a bearer token to a public route says something untrue about
itself.

Three rules carry most of the weight, and a fourth one was added when the
browse view outgrew the page it was drawn on:

**Every cache key is written down once**, in `lib/query-keys.ts`. A key
is a promise about what the data is and how fresh it is, shared by the
thing that fetches it and the thing that invalidates it. When those are
two different literals, one of them eventually is not updated, and the
user sees a stale list with no way to tell. This is not hypothetical:
the project list was cached under three different keys while every
invalidation targeted one of them, so creating a project in the admin
console left the editor and the search filters showing the old list.

**Every query lives in a hook** under `lib/queries/`. A page that
declares its own `useQuery` re-declares the key, the stale time and the
`enabled` condition, and those are exactly the things that have to agree
across call sites.

**Every shortcut is written down once**, in `lib/shortcuts.ts`. The
sheet and the key handler read the same list, so a shortcut that is
shown is a shortcut that works, and one that does not work here says
where it does instead of being quietly left out. A shortcut is a
*command* rather than a key: it may be answered by more than one key,
and it may be answered by a key only on some pages. A page adds its own
commands to the list while it is on screen, which is the only way a
handler that lives on the document can reach a button that belongs to a
page. A key with a modifier is the app's only where the app has said it
will be: the browser's own shortcuts are the reader's, so Ctrl+S saves
the draft in the editor and is the browser's everywhere else.

**Derived state is derived, not synchronised.** The editor's
classification follows the attribution; it is computed, not copied into
state by an effect. The editor's form state is initialised from the
article and the form is keyed on the article's id, so a newly loaded or
revealed article starts the form afresh, instead of an effect with a ref
sentinel, which exists only to work around a shape of state that should
not have been chosen.

**A view is a reader arriving, and it is recorded when the page opens.**
It used to be counted by reading the article, which meant the counter went
up on every fetch, and the article is fetched again whenever something
about it changes (a verification, a comment, the window regaining focus),
so pressing a button on the page counted as a reader arriving and the
number on the sidebar was a count of refetches. The page now says when
somebody opened the article, and the API counts it: once an hour per
reader, because one reader reading an article is still one reader.

**Nothing about a view is waited for.** The page fires the request and
forgets it; the API answers "noted" and counts in the background. So the
number on the page is the number that was there when the reader arrived:
the count that lands a moment later moves nothing under their hand, and a
number that moves while somebody is reading it is a number nobody trusts.
The rail is keyed on the article's id, so opening another article starts
the count afresh.

**A view that lists things asks for them as the reader reaches them.**
The browse view is the client → project → articles tree. It used to fetch
every article in the knowledge base and draw the tree out of them, which
cost the whole corpus to open a page whose purpose is to find one
client's issues. It now fetches the *shape* of the base (the clients,
the projects, how much each holds) and then each group asks for its
articles when the group comes into view. There is no button: the work
happens where the reader is.

A group is read a **page** at a time (fifty articles, the API's own
default page size) and the next page is asked for when the reader is
near the end of what they have read. A group of thirty-six articles
arrives whole in one answer, which is what the reader sees under the
header that says there are thirty-six; a group of ten thousand arrives
fifty at a time, and the server is never asked for all of it at once.
The pages are asked for by *offset*, so the second page starts where the
first one stopped rather than asking for the first fifty again.

The paging used to be driven by a sentinel row at the end of the group
that fired when the reader reached it, which was two bugs in one: a
reader who scrolled past the end of a group before its next page arrived
left the group short of the articles it said it held, and the reader who
scrolled back saw the missing ones arrive from nowhere. The sentinel is
gone. The row at the end of a group asks for the next page as soon as it
is *drawn*, which is just before the reader reaches it, and it cannot
be passed over without being drawn, because the windowed list draws it
on the way past.

The rows themselves are windowed (`@tanstack/react-virtual`), so the
document holds the rows on the screen rather than every row there is:
the same reason a long list is windowed anywhere else. The tree is
flattened into rows to do it: a windowed list needs rows whose heights
do not change, and a client card whose articles arrive as the reader
scrolls is a row that grows.

**The space a group's articles will take is kept while they are on their
way.** The tree says how many articles a group holds, so the rows under
its header are known before a single article has been fetched, and the
space is held for them. This is what makes the page load the way it
should. Without it the tree is nothing but headers while the articles
are in flight, so it is a page tall, so every group is on the screen at
once, so every group is fetched at once: the whole knowledge base, on
opening the page, before the reader has scrolled to any of it. With the
space the tree is the size it is going to be from the first frame, the
scrollbar is honest, and the window covers the group the reader is at
and nothing else.

**An answer that needs a reason asks for it first.** "Worked" is one tap,
because a reader confirming a fix should not have to write anything to be
useful. "Didn't work" and "a different cause" are claims that the article
is wrong, and a claim without a reason is not something the author can act
on, so the verdict waits for a note. The note is written in the one box
the page has (the note box under the buttons, which becomes the note box
while the verdict waits). A second text area on top of it would be two
boxes asking the same question, and the reader would not know which one
the answer belonged in. The API refuses the verdict without a note, so the
rule is the same whichever way it is reached.

**What the readers said is shown with the discussion.** A note that says
the fix did not work is a reader telling the author why, and the author
reads it where they read everything else about the article: under the
comments, not under the buttons, where it looked like a verdict of its
own. The one text appears in one place.

**Reading mode is a reader's setting, and it is kept.** A developer
arrives with a stack trace and wants the fix, not the version history,
the classification, the client it belongs to and the navigation rail.
Reading mode takes all of that away: one column, a comfortable measure,
a larger face, and the page scrolling with the window rather than
inside a panel.

Three things about it are decisions rather than details. It is a
preference of the reader and not a property of the article, so it is
stored on the client and survives the page being replaced by the next
one: a reader who wants it wants it for every article. It applies to
articles and to nothing else, because an editor is a form and a form is
not read. And the way out of it is on the page rather than in the rail,
because the rail is what reading mode takes away, and the switch that
turned it on would otherwise be somewhere a reader had to go looking
for.

The layout is drawn by one set of rules rather than by the components,
because it is one decision about how an article looks when it is being
read, and a decision spread over six files is six decisions that can
drift apart. The scope is the `data-reading` attribute on the article's
wrapper.

### 15.4 Documented exceptions

Rules that are not absolute, and the reason for each:

| Exception | Why |
|---|---|
| The taxonomy's reads do not open a user transaction | The taxonomy is a filter dimension, not a secret: every reader may read every tag and every tag link. The read rules do not narrow them, so opening a transaction to set an identity that nothing reads would cost a round trip per read. Its *writes* do open one, because the write checks the caller's role. |
| The search's SQL lives in `search-query.ts`, not in a repository | A search is one `WITH` clause that four queries select from: the results and the three facet counts. It has to be the same set of rows in all four, or the facet counts describe a different search than the results. It cannot be expressed as a row-by-row fetch. |
| The view counter is moved by a trigger, not by the application | A reader who may read an article is not necessarily allowed to write to one (a viewer may read and may not change) and the count is not a change to the article. The trigger runs as the owner of the schema, so the count moves for every reader and the audit columns stay untouched: reading an article does not change it. |
| The view is counted after the answer, not before it | A reader came to read an article, not to wait for a counter. The endpoint answers "noted", and the counting happens afterwards, in the background, with the failure caught and logged rather than left to escape. |
| The auth module reads the user row through its own repository | Resolving a principal means reading and provisioning the user row *before* the application knows who the user is, and the user row belongs to that path alone. Its queries live in `IdentityRepository`, so the rule that SQL is written in a repository holds here too. It used to have a connection of its own, on a role granted on three tables; that connection went when the application moved to the superuser, and nothing else changed. |
| `withUser` is the single choke point for application queries | It is stated in `db/database.ts` and it holds, with the exceptions above. The reason it matters: a query that bypasses it runs without the caller's identity, and so without the share link and without the caller's stamp on the rows it writes. The read rules do not depend on it: they are in the query itself. |
| The excerpt is sent as segments rather than as marked-up text | `ts_headline` marks the matched words with a pair of delimiters, and the delimiters had to change. `<mark>` is text an author can write, so a symptom containing one makes the boundary ambiguous, and the client that parses an ambiguous boundary is the client that can be handed a script. The delimiters are private-use characters, stripped out of the source text before the search runs, and the API returns the pieces with a flag rather than a string with tags in it. |

### 15.5 Keeping it honest

The principles are only worth stating if they are checkable.

- **Typecheck.** `npm run typecheck` runs in each app. A layer
  boundary that has been crossed wrongly usually shows up here: a
  controller that reaches for a repository, a component that imports a
  query client directly.
- **A grep.** The rule that SQL is written in a repository is checkable,
  so it is checked:

  ```
  grep -rnE 'selectFrom|insertInto|updateTable|deleteFrom|\.findMany|\.findFirst|\.findUnique|\.createMany|\.create\(\{|\.update\(\{|\.upsert\(\{|\.deleteMany|\.delete\(\{' \
    backend/src/modules --include='*.service.ts'
  ```

  It returns nothing. No service writes SQL.

  It names both query builders: the Kysely methods the system used to
  have, and the Prisma ones it has now. A service that calls `findMany`
  is a service that builds a query, and the rows belong to a repository.

  It is a regular expression, because a basic grep reads `\{` as the
  start of an interval and fails on it, and a grep that fails is a grep
  that passes everything.
- **Another grep.** The rule that the API sends data rather than markup is
  checkable too, so it is checked:

  ```
  grep -rn 'dangerouslySetInnerHTML' frontend/src
  ```

  It returns nothing. An article body is written by one developer and
  shown in another's browser, so it is untrusted input, and untrusted
  input that is rendered as markup is a script running with the reader's
  session.
- **Tests.** The unit tests cover the pure parts: fingerprinting, query
  classification, code-block parsing, secret scanning, and the shape of
  the search's SQL. The last of those matters more than it looks: the
  search is built from SQL fragments, and a fragment that is missing a
  comma is not a type error. It is a 500 on the one request the product
  exists for. The test compiles the queries without a database and reads
  the SQL, because nothing else can.
- **Review.** The question at review is not "is this clean?" but "how many
  reasons does this have to change?" A second reason is a split.
- **Deleting dead code.** A constant that nothing reads is a rule
  nothing enforces. Several of them (`roleAtLeast`, the duplicate
  similarity threshold) were declared and then re-implemented inline
  somewhere else, which is worse than not having declared them at all.

### 15.6 What this does not mean

Three things are deliberately *not* principles here:

**Not abstraction for its own sake.** An interface with one
implementation and no second one planned is a layer of indirection that
buys nothing. Where an interface exists in this codebase (`ObjectStorage`)
the second implementation is already committed to.

**Not a ban on conditionals.** A branch that distinguishes two states
once is clearer than a table with two rows. The tables are for closed sets
that grow.

**Not a style guide.** This section says what the layers are and what
each one may do. It does not say how to name things, how to format them,
or which editor to use. Those are settled by the linter, or they do not
matter.

---

## 16. Decisions log

| # | Decision | Alternatives considered | Rationale |
|---|---|---|---|
| 1 | NestJS + React | Spring Boot, FastAPI, .NET | TypeScript end-to-end; matches a likely JS-fluent team; fast iteration |
| 2 | Shared DB + RBAC | Per-client isolation, hybrid | Cross-client reuse is the KB's compounding value; the client is attribution rather than audience, enforced with the read rules rather than schema sprawl |
| 3 | Postgres full-text + trigram | Elasticsearch, vector search | No extra infrastructure at this scale; zero index lag suits direct publish; a search tier can be added later behind the same interface |
| 4 | No AI in v1 | Semantic search, AI drafting | Not needed for the core loop; fastest to usable; easiest position under client AI clauses |
| 5 | Keycloak | Local accounts, Entra/Google direct | Keycloak owns roles and client-group mapping while staying vendor-neutral; Google federates in for identity + MFA |
| 6 | GCP | Azure, on-prem | Client decision |
| 7 | Direct publish | Review queue | Simpler; quality controlled after publication via verification and ranking. `pending_review` remains available in the enum without a migration |
| 8 | No git integration | GitHub/GitLab sync | Halves Phase 3; avoids OAuth provider integrations, a credential vault, and KMS keys; drift handled via `version_scope` |
| 9 | Explicit data classification | Scope only, tags only | Confidentiality needs an explicit label even once visibility is open |
| 10 | Open visibility: no scope | Gating articles per client | IQZ developers already hold every client's code; gating added friction without protection. `client`/`project` stay as attribution |
| 10 | Curated + free-form + auto error codes | Curated only, free-form only | Low authoring friction without uncontrolled taxonomy drift; auto-extraction supplies high-trust tags without manual typing |
| 11 | Internal to IQZ only | Client portal, client issue submission | Simplest auth and scoping; a portal is a v2 project |
| 12 | Network path deferred | VPN, public endpoint | Decision depends on the org's existing connectivity, which is not yet known |
| 13 | Layered design with SRP/DRY/SOLID boundaries (§15) | One large service per domain; a flat API client; no shared package | Each layer has one reason to change; the shared package holds the vocabulary so the API and the SPA cannot disagree about a permission, a label or a cache key. The boundaries are stated as rules a reviewer can check, not as a style guide |

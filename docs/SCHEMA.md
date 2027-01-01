# IQZ KB: Database Schema

Reference for the PostgreSQL schema. The migrations in
`backend/src/db/migrations/` are the source of truth; this document describes
what they produce.

The picture of it (all nineteen tables and the relationships between them) is
in [erd.md](erd.md), as an SVG to attach, a Mermaid diagram and a plain-text
version. It is generated from a model that mirrors the migrations:
`node docs/erd.mjs`.

| Migration | Contents |
|---|---|
| `001_core_schema.js` | Enums and 18 tables |
| `002_search_indexes.js` | Generated `tsvector` columns and the search indexes |
| `003_row_level_security.js` | The policies that were there, the helper functions, the grants. The policies were dropped again by `2_remove_row_level_security` |
| `004_uuid_v7.js` | `uuid_generate_v7()` and the id defaults |
| `005_identity_role.js` | The privileged `iqz_identity` role |
| `006_remove_scope.js` | Drops the `scope` column and enum; opens up visibility |
| `007_uuid_v7_volatility.js` | Fixes `uuid_generate_v7()` being wrongly `IMMUTABLE` |
| `008_admin_role_override.js` | `users.identity_role` and `users.role_override` |
| `009_display_names.js` | `app_display_names()` reads a display name without the rest of the user row |
| `010_impression_click_policy.js` | Tightens the impression insert and update policies |
| `011_audit_log_append_only.js` | The audit log refuses updates and deletes |
| `012_outdated_articles_reachable.js` | Outdated articles stay searchable, so the ranking penalty can apply |
| `013_tag_aliases_by_slug.js` | Records a tag alias by the slug that was merged away |
| `014_version_scope_separator.js` | |
| `015_audit_columns.js` | The six audit columns on every table; the actor columns are renamed to `created_by` |
| `016_grant_subject_and_actor.js` | A grant's subject and the actor who made it are different people |
| `017_write_policies_exclude_select.js` | The write policies are split by command, so they do not grant reads |
| `018_deleted_rows_are_filtered_by_the_application.js` | The read policies stop hiding deleted rows, because Postgres will not let an update create one |
| `019_tag_similarity_ignores.js` | The tag pairs a curator has decided are not duplicates |
| `020_article_views.js` | The views: a reader opening an article, counted once an hour |
| `021_article_updated_in_the_past.js` | Pulls the seeded articles' "updated" dates back to the day they were written. The seed had given thirty of them a date ahead of today |
| `022_article_error_fragment.js` | The error fragment: the informative line of the error signature, generated |

---

## Entity relationships

```
users ──┬── user_client_access ──> clients ──> projects ──┐
        │                                                      │
        ├── verifications ────────────────────────────────┐  │
        ├── comments ──────────────────────────────────┐  │  │
        ├── article_revisions ────────────────────────┐ │  │  │
        ├── bookmarks ────────────────────────────────┐ │  │  │
        └── search_queries ──> article_impressions ───┘ │  │  │
                                                           │  │
        articles <─────────────────────────────────────────┘  │
        ├── article_code_blocks                                  │
        ├── attachments                                          │
        ├── article_views                                        │
        ├── article_tags ──> tags ──> tag_aliases
tags ──> tag_similarity_ignores               │
        └── duplicate_of_id / superseded_by_id (self) ───────────┘

audit_log: standalone, written on every privileged action
```

---

## Enums

| Enum | Values |
|---|---|
| `article_status` | `draft`, `published`, `outdated`, `archived` |
| `data_classification` | `general_knowledge`, `client_internal`, `client_confidential`, `secret` |
| `tag_kind` | `technology`, `category`, `error_code`, `environment`, `layer`, `freeform` |
| `verification_outcome` | `worked`, `did_not_work`, `different_cause` |

---

## Tables

All primary keys are `uuid`, defaulting to `uuid_generate_v7()` (migration 004)
so inserts stay index-local. All timestamps are `timestamptz`.

Every table carries the same six audit columns (`created_at`, `created_by`,
`updated_at`, `updated_by`, `deleted_at`, `deleted_by`) so that every row
can say who made it, who last changed it, and who removed it. The only
exception is `audit_log`, which is append-only by design.

### `users`

A local mirror of a Keycloak user. Provisioned on first sign-in.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `keycloak_sub` | `text` | Unique. The Keycloak subject claim |
| `email` | `text` | Unique |
| `display_name` | `text` | |
| `role` | `text` | `admin` \| `editor` \| `developer` \| `viewer`. The **effective** role, the one the request carries |
| `identity_role` | `text` | The role the identity provider asserted. Written by the auth service on every resolve |
| `role_override` | `text` | A role pinned by an administrator. `NULL` for everyone, in which case the token wins |
| `is_active` | `boolean` | Default `true`. Deactivated users cannot sign in |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

Indexes: PK, `keycloak_sub` (unique), `email` (unique), `role`.

#### Where the role actually comes from

Roles originate in the identity provider and arrive in the token. The
effective role is `role_override ?? identity_role`, and the auth service
re-asserts `identity_role` on every resolve, so the token wins unless an
administrator has pinned one.

The override exists because the admin console has to be able to change a
role, and a role written straight into `role` would be overwritten within a
minute. Pinning is deliberately reversible and visible: `role_override` is
`NULL` for everyone else, and clearing it hands the role back to Keycloak.

### `clients`

A customer organisation.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `slug` | `text` | Unique. Matches the Keycloak group suffix (`client-<slug>`) |
| `name` | `text` | |
| `description` | `text` | |
| `is_active` | `boolean` | Default `true` |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

### `projects`

Work inside a client.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `client_id` | `uuid` | → `clients.id`, `ON DELETE CASCADE` |
| `slug` | `text` | Unique per client |
| `name` | `text` | |
| `description` | `text` | |
| `repo_url` | `text` | Informational only. No git integration |
| `tech_stack` | `text[]` | |
| `status` | `text` | Default `active` |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

### `user_client_access`

Which users may see which clients.

| Column | Type | Notes |
|---|---|---|
| `user_id` | `uuid` | → `users.id`, `ON DELETE CASCADE` |
| `client_id` | `uuid` | → `clients.id`, `ON DELETE CASCADE` |
| `source` | `text` | `keycloak` \| `manual` |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

Composite PK `(user_id, client_id)`: the subject of the grant. The administrator who granted it is `created_by`.

`source` matters: `keycloak` grants are reconciled from the user's Keycloak
groups on every token resolution, so revoking a group revokes access. `manual`
grants are left alone by that reconciliation.

### `articles`

The knowledge base entry. This is the hot table.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `slug` | `text` | Unique. URL segment |
| `title` | `text` | Phrased as a symptom |
| `symptom` | `text` | What the developer sees |
| `error_signature` | `text` | The raw stack trace or log excerpt |
| `error_fingerprint` | `text` | SHA-256 of the normalised signature. Line numbers stripped |
| `error_fragment` | `text` | Generated. The informative line of the signature: the one that names the exception |
| `root_cause` | `text` | |
| `solution_md` | `text` | The fix, as markdown |
| `code_text` | `text` | Every code block concatenated. Feeds the `code_tsv` vector |
| `classification` | `data_classification` | Default `client_internal` |
| `client_id` | `uuid` | → `clients.id`, `ON DELETE CASCADE`. Decides who may read the article: the developers granted the client, and curators. `NULL` for cross-client articles, which every signed-in developer may read |
| `project_id` | `uuid` | → `projects.id`, `ON DELETE CASCADE`. Attribution. `NULL` for articles not tied to a project |
| `version_scope` | `text` | Comma separated, e.g. `Spring Boot 3.2.x, Hibernate 6.4`. Drives the staleness hint |
| `status` | `article_status` | Default `draft` |
| `duplicate_of_id` | `uuid` | → `articles.id`, `ON DELETE SET NULL` |
| `superseded_by_id` | `uuid` | → `articles.id`, `ON DELETE SET NULL` |
| `published_by` | `uuid` | → `users.id` |
| `published_at` | `timestamptz` | |
| `view_count` | `integer` | Default `0` |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed. See below |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

Indexes: PK, `slug` (unique), `client_id`, `project_id`, `status`,
`error_fingerprint`, and a trigram index on `error_fragment` and on
`title`.

#### What "updated" means

`updated_at` is when somebody **changed the article**: its text, its
status, its attribution, its classification. It is the date the header
shows as *"updated 3d ago"*, and the staleness hint is measured from it.

Two things deliberately do **not** move it:

- **Reading the article.** The view counter is moved by a trigger that
  writes `view_count` and nothing else. Reading an article is not a
  change to it.
- **Verifying it.** A verification is a row of its own; it never touches
  the article.

A date in the future means a row was written with a date nobody checked,
and the page says the date rather than pretending it happened. The
performance seed did exactly that to thirty articles; migration 021
pulls those dates back to the day the articles were written, and the seed
no longer writes them.

#### The attribution rule

The only constraint left is coherence: a project belongs to a client, so an article naming a project must also name its client. Whether a reader may see the article is decided by its client and the reader's grants, not by a constraint.

#### Generated search columns

Added by migration 002. They recompute inside the same transaction as the
write, so there is no index lag.

| Column | Type | Built from |
|---|---|---|
| `prose_tsv` | `tsvector` | `title` (A), `symptom` (A), `root_cause` (B), `solution_md` (D): `english` config, stemmed |
| `code_tsv` | `tsvector` | `error_signature` (C), `code_text` (C): `simple` config, **not** stemmed |

The split matters: the `simple` dictionary leaves identifiers intact, so a
search for `NullPointerException` matches. Stemming would mangle it into
`nullpointerexcept` and never match what a developer actually pastes.

#### The error fragment

`error_fragment` is generated from `error_signature`: the first line that
names an exception, and failing that the first line of all. It is the unit
the fingerprint cannot cover. The fingerprint is the exception class and the
top three frames, so two projects that hit the same null claim in different
services have the same error and different fingerprints. The fragment is the
line that says what went wrong, and it is the same in both.

It is generated rather than written so that there is one rule for it rather
than two that can drift apart, and so that the existing articles are filled
in without a backfill script that has to agree with the application.

### `article_code_blocks`

Fenced code blocks parsed out of `solution_md` on save.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `article_id` | `uuid` | → `articles.id`, `ON DELETE CASCADE` |
| `position` | `integer` | Order within the article. Unique per article |
| `language` | `text` | Normalised (`js` → `javascript`) |
| `content` | `text` | |
| `content_hash` | `text` | SHA-256. Detects drift |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

### `attachments`

Uploaded files. The bytes live in object storage; only the metadata is here.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `article_id` | `uuid` | → `articles.id`, `ON DELETE CASCADE` |
| `filename` | `text` | Original name |
| `mime_type` | `text` | |
| `size_bytes` | `bigint` | |
| `storage_key` | `text` | Unique. `clients/{clientId}/articles/{articleId}/{uuid}-{name}` |
| `checksum` | `text` | |
| `extracted_text` | `text` | Extracted from textual files. Makes logs and diffs searchable |
| `classification` | `data_classification` | Inherits the article's. Escalated to `secret` if the scanner flags it |
| `scan_status` | `text` | `pending` \| `clean` \| `flagged` \| `blocked` |
| `status` | `text` | `pending` \| `ready` \| `failed` |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

### `verifications`

Did the fix work? The signal that separates a proven fix from a plausible one.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `article_id` | `uuid` | → `articles.id`, `ON DELETE CASCADE` |
| `created_by` | `uuid` | → `users.id`, `ON DELETE CASCADE` |
| `outcome` | `verification_outcome` | |
| `note` | `text` | Required with `did_not_work` and `different_cause`: see below |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

Unique `(article_id, created_by)`: one verdict per person per article.

**A verdict that says the fix did not work has to say why.** `worked` is one
tap and needs no words. The other two outcomes are a claim that the article
is wrong, and a claim without a reason is not something the author can act
on, so the API refuses a `did_not_work` or `different_cause` without a
note, and the notes that come with them are shown with the discussion, on
the article.

### `comments`

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `article_id` | `uuid` | → `articles.id`, `ON DELETE CASCADE` |
| `parent_id` | `uuid` | → `comments.id`, `ON DELETE CASCADE`. Threaded replies |
| `body_md` | `text` | |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

### `article_revisions`

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `article_id` | `uuid` | → `articles.id`, `ON DELETE CASCADE` |
| `revision` | `integer` | Unique per article |
| `snapshot` | `jsonb` | Full article row at that revision |
| `edit_summary` | `text` | |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

### `bookmarks`

| Column | Type | Notes |
|---|---|---|
| `created_by` | `uuid` | → `users.id`, `ON DELETE CASCADE` |
| `article_id` | `uuid` | → `articles.id`, `ON DELETE CASCADE` |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

Composite PK `(created_by, article_id)`.

### `tags`

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `slug` | `text` | Unique |
| `display_name` | `text` | |
| `kind` | `tag_kind` | Default `freeform` |
| `is_canonical` | `boolean` | Default `false`. Curated tags are canonical |
| `created_by` | `uuid` | → `users.id` |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

Indexes: PK, `slug` (unique), `kind`, `is_canonical`.

### `tag_aliases`

Resolves a spelling to a canonical tag: `springboot` → `spring-boot`.

| Column | Type | Notes |
|---|---|---|
| `created_at` | `timestamptz` | When the row was written |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |
| `alias_slug` | `text` | The name that was merged away. A slug, not a reference. The tag row it used to be is gone, and an alias that goes with it records nothing |
| `canonical_tag_id` | `uuid` | → `tags.id`, `ON DELETE CASCADE` |

Composite PK `(alias_slug, canonical_tag_id)`.

### `tag_similarity_ignores`

A pair a curator has decided is **not** a duplicate worth merging. The
near-duplicate worklist leaves the pair alone.

| Column | Type | Notes |
|---|---|---|
| `created_at` | `timestamptz` | When the row was written |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |
| `tag_id` | `uuid` | → `tags.id`, `ON DELETE CASCADE`. The free-form tag that resembles the curated one |
| `canonical_tag_id` | `uuid` | → `tags.id`, `ON DELETE CASCADE`. The curated tag it resembles |

Composite PK `(tag_id, canonical_tag_id)`. The two ids must differ (a
`CHECK` constraint).

A *pair* and not a tag: a free-form tag can resemble one curated tag and
be nothing like another, and ignoring one of them says nothing about the
other.

### `article_tags`

| Column | Type | Notes |
|---|---|---|
| `created_at` | `timestamptz` | When the row was written |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |
| `article_id` | `uuid` | → `articles.id`, `ON DELETE CASCADE` |
| `tag_id` | `uuid` | → `tags.id`, `ON DELETE CASCADE` |
| `source` | `text` | `author` \| `auto_extracted` \| `suggested` |

Composite PK. `source` distinguishes a machine-parsed error code (high
trust) from a hand-typed one.

### `search_queries`

Every search is logged. Zero-result rows are the raw material for the
unmet-demand dashboard.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `created_by` | `uuid` | → `users.id`, `ON DELETE SET NULL` |
| `raw_query` | `text` | As typed |
| `normalized_query` | `text` | Lowercased, punctuation stripped. Used to group |
| `query_kind` | `text` | `text` \| `stack_trace` \| `error_code` |
| `filters` | `jsonb` | The filter set that was applied |
| `result_count` | `integer` | Default `0` |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

Indexes: PK, `result_count`, `normalized_query`.

### `article_impressions`

Which articles were returned for which query, and whether they were clicked.

| Column | Type | Notes |
|---|---|---|
| `created_at` | `timestamptz` | When the row was written |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |
| `query_id` | `uuid` | → `search_queries.id`, `ON DELETE CASCADE` |
| `article_id` | `uuid` | → `articles.id`, `ON DELETE CASCADE` |
| `position` | `integer` | Rank in the result list |
| `clicked` | `boolean` | Default `false` |

Composite PK `(query_id, article_id)`.

### `article_views`

A reader opening an article.

The view count used to be moved by reading the article, which meant it
went up on every fetch. The article is fetched again whenever something
about it changes, so pressing a button on the page counted as a reader
arriving. A view is now recorded rather than inferred: the web app
says when somebody opened the article, and the row is written here.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `article_id` | `uuid` | → `articles.id`, `ON DELETE CASCADE` |
| `user_id` | `uuid` | → `users.id`, `ON DELETE CASCADE`. The reader |
| `viewed_hour` | `timestamptz` | The hour the view falls in. Default `date_trunc('hour', now())` |
| `created_at` | `timestamptz` | When the row was written |
| `created_by` | `uuid` | → `users.id`. Who wrote it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was deleted. `NULL` while it is still there |
| `deleted_by` | `uuid` | → `users.id`. Who deleted it |

Unique on `(article_id, user_id, viewed_hour)`: a reader counts once an hour
per article, and the second open inside the hour is refused by the index
rather than by a rule somebody has to remember.

The counter itself is still `articles.view_count`. A trigger moves it, and
the trigger runs as the owner of the schema. A reader who may read an
article is not necessarily allowed to write to one, and the count is not a
change to the article. The API answers "noted" and writes the view
afterwards, so the counting is not in the reader's way.

### `article_share_links`

A link that opens one `secret` article to whoever holds it.

A `secret` article is not discoverable by anybody but its author and the
curators, and since migration 031 it is not readable by a developer with
no grant on its client. A share link is how the author hands it to
somebody who needs it: any signed-in colleague who holds a live link can
open that one article, whatever their access to its client.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` | PK |
| `article_id` | `uuid` | → `articles.id`, `ON DELETE CASCADE` |
| `token_hash` | `text` | SHA-256 of the token, hex. Unique. The token itself is never stored, so a read of this table hands nobody a working link |
| `created_at` | `timestamptz` | When the link was made |
| `created_by` | `uuid` | → `users.id`. Who made it |
| `updated_at` | `timestamptz` | When it was last changed |
| `updated_by` | `uuid` | → `users.id`. Who changed it |
| `deleted_at` | `timestamptz` | When it was revoked. `NULL` while it still works |
| `deleted_by` | `uuid` | → `users.id`. Who revoked it |

A revoked link is a soft-deleted row, the same shape a revoked grant has,
and there is no delete policy on the table: a link is revoked and never
removed, so the hand that made one and the hand that took it back are
both on the record. It is not in the list of links, because it no longer
does anything.

Revoking a link removes the link's authority and nothing else. A reader
who already holds a grant on the article's client can open the article
with or without the link, and content that was already read cannot be
taken back.

Only the author of the article and the curators may read, create or
revoke the rows. The token in a request is hashed by the API and set as
`app.share_token_hash` beside `app.user_id`, and `articles_select` asks
`app_shared_article_ids()` which article, if any, that hash names.

### `audit_log`

| Column | Type | Notes |
|---|---|---|
| `id` | `bigint` | PK, identity |
| `actor_id` | `uuid` | → `users.id` |
| `action` | `text` | e.g. `article.publish`, `article.reveal`, `attachment.reveal` |
| `entity_type` | `text` | |
| `entity_id` | `uuid` | |
| `meta` | `jsonb` | |
| `created_at` | `timestamptz` | |

Indexes: PK, `(entity_type, entity_id)`, `created_at`.

---

## Indexes

### Search

```sql
CREATE INDEX articles_prose_tsv_idx      ON articles USING gin (prose_tsv);
CREATE INDEX articles_code_tsv_idx       ON articles USING gin (code_tsv);
CREATE INDEX articles_title_trgm_idx     ON articles USING gin (title gin_trgm_ops);
CREATE INDEX articles_errsig_trgm_idx    ON articles USING gin (error_signature gin_trgm_ops);
CREATE INDEX articles_fingerprint_idx    ON articles (error_fingerprint)
  WHERE error_fingerprint IS NOT NULL;
```

### Partial indexes over published rows

```sql
CREATE INDEX articles_published_client_idx  ON articles (client_id)   WHERE status = 'published';
CREATE INDEX articles_published_project_idx ON articles (project_id)  WHERE status = 'published';
CREATE INDEX articles_status_updated_idx    ON articles (status, updated_at DESC);
```

### Facets and analytics

```sql
CREATE INDEX article_tags_tag_idx        ON article_tags (tag_id);
CREATE INDEX search_queries_unmet_idx    ON search_queries (normalized_query, created_at DESC)
  WHERE result_count = 0;
```

### The dashboard's series

The dashboard groups rows by the moment they happened, so those columns
carry indexes of their own.

```sql
CREATE INDEX articles_created_at_idx         ON articles (created_at);
CREATE INDEX articles_published_at_idx       ON articles (published_at);
CREATE INDEX verifications_created_at_idx    ON verifications (created_at);
CREATE INDEX article_views_created_at_idx    ON article_views (created_at);
```

---

## Access control

There is no Row Level Security. The read rules are in the application, in
`backend/src/db/visibility.ts`, and every query that reads a client, a
project or an article carries them. The policies that used to hold the same
rules were dropped by migration `2_remove_row_level_security`: they were a
second copy of rules the application already enforces, and a second copy is a
copy that can drift.

Three roles exist, and the application runs on the superuser:

| Role | Used for | Grants |
|---|---|---|
| `postgres` | The application at runtime, and the migrations. | Everything |

The application has one connection, `DATABASE_URL`, and it is the superuser.
The read rules are in the application, so the database has nothing to refuse.
A deployment that wants the database to be able to refuse a query points
`DATABASE_URL` at a limited account instead; the rules are in the query, so
they hold whichever role the application connects as.

Two more roles existed until migration `3_drop_the_unused_roles`: `iqz_app`,
which the application ran on, and `iqz_identity`, which the sign-in path ran
on. The migrations before that one grant to them, so they have to exist
while the migrations run; the last one takes the grants away and drops them.
`npm run db:create` creates them only when it creates the database, for
that reason.

### The read rules

| Who | Can read |
|---|---|
| Admin, editor | Everything |
| Developer, viewer | Granted clients and their projects; their own articles in any status; published or outdated articles that have no client or project, belong to a granted client, or are opened by a share link |

A published or outdated article is visible to the developers granted its
client, and to the curators. An article that belongs to no client is visible
to every signed-in developer, because there is no client to be granted. What
stays private is a draft: its author and the curators see it, nobody else
does.

The share link is the last arm, and it sits inside the published-and-outdated
branch: a token opens one article and nothing else, and opens nothing at all
once the article is a draft or archived, whatever the link's row says.

`secret` articles are a separate rule, in
`backend/src/modules/articles/secret-visibility.ts`: they are hidden from
lists and searches unless the reader is their author or a curator. The two
rules are applied together, with `AND` rather than by spreading one into the
other, because each has an `OR` of its own.

The related-article list is narrower still. It carries no `secret` article
for anybody but a curator, the author included: the author exception is
there so that an author can find what they wrote in a search, and a list
of lookalikes is not that. The list is a way into more of the knowledge
base than the reader was shown, and a title is enough to make that worth
refusing.

### Helper functions

All `SECURITY DEFINER`, owned by the migration role (a superuser). Executable
by the owner, and by nobody else: two of them delete, and they
take no argument about who is calling.

| Function | Returns |
|---|---|
| `app_current_user_id()` | `uuid`: the `app.user_id` setting, or `NULL` |
| `app_shared_article_ids()` | `uuid[]`: the articles the request's share token names, or an empty array |
| `app_current_share_link_id()` | `uuid`: the id of the link the request's share token belongs to, or `NULL` |
| `app_display_names(ids)` | the display names of the given users, and nothing else about them |
| `app_slug_is_taken(candidate)` | `boolean`: whether the slug is taken |
| `app_soft_delete_attachments(article)` | `integer`: the attachments soft-deleted |
| `app_purge_audit_log(days)` | `integer`: the audit rows purged |
| `app_purge_search_analytics(days)` | `integer`: the search analytics purged |

Three more are left from the policy machinery and have no caller:
`app_is_admin()`, `app_granted_client_ids()` and `app_can_write()`. They
answer questions the application answers itself, from the request.

### How the current user reaches the database

The API opens a transaction and sets a transaction-local setting:

```sql
SELECT set_config('app.user_id', '<uuid>', true);
```

The `true` makes it transaction-local, so it evaporates afterwards and a
pooled connection never carries one user's identity into another user's
query. Every application query goes through `withUser()` in
`backend/src/db/database.ts`.

A request that carries a share link's token sets a second setting the same
way, `app.share_token_hash`, to the hash of the token. An unset setting and
an empty one both mean "no token", so a request without a link is exactly
what it was before share links existed.

The setting is what the functions above read. It is not what decides what a
reader may see: the read rules are in the query.

### Child tables

Comments, verifications, attachments, revisions, code blocks and bookmarks
all inherit the parent's visibility, because every one of them is filtered by
the visibility of the article it hangs off. A comment on an article the user
cannot see is therefore invisible too.

### The views

`article_views` is written by readers: a reader may record that they read an
article, and only for themselves, and only for an article they may open. The
application resolves the article with the read rules before the row is
written, so a draft that belongs to somebody else cannot be counted by a
reader who cannot open it.

### Taxonomy, clients, projects

`tags`, `tag_aliases` and `tag_similarity_ignores` are readable by
everyone. Writes require `admin` or `editor`. `clients` and `projects` are
visible only if the user holds a grant on the client; admins and editors see
all. Writing a client or a project is the administrator's alone: those
routes are `admin` only, and an editor reads the catalogue rather than
changing it.

---

## Verifying against a live database

```sql
-- Every table and its size
SELECT relname AS table, n_live_tup AS rows
  FROM pg_stat_user_tables
 ORDER BY n_live_tup DESC;

-- Columns of one table
\d articles

-- Confirm there is no Row Level Security left
SELECT relname, relrowsecurity
  FROM pg_class
 WHERE relnamespace = 'public'::regnamespace
   AND relkind = 'r'
   AND relrowsecurity
 ORDER BY relname;

-- Confirm there are no policies left
SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public';

-- Which role am I, and what may it reach?
SELECT current_user, session_user;
SELECT table_name, string_agg(DISTINCT privilege_type, ', ')
  FROM information_schema.role_table_grants
 WHERE grantee = current_user
 GROUP BY table_name
 ORDER BY table_name;

-- Who may call the functions the application calls?
SELECT p.proname, p.proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname LIKE 'app_%'
 ORDER BY p.proname;
```

---

## Conventions

| Convention | Value |
|---|---|
| Primary keys | `uuid`, `uuid_generate_v7()`: time-ordered, so inserts stay index-local |
| Timestamps | `timestamptz`, UTC |
| Enums | Postgres enums, not lookup tables: the value set is small and closed |
| Soft deletes | `deleted_at` / `deleted_by`. A deleted row is kept, stamped, and filtered out of every read. Articles also have an `archived` status, which takes one out of circulation without deleting it |
| Optimistic locking | Not used. Rows are edited under the read rules without a version column |
| Audit columns | Every table carries all six: `created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`, `deleted_by` |

# IQZ KB: ERD

The entity relationship diagram, in the three forms it is needed in.

| File | What it is | Use it for |
|---|---|---|
| [erd.svg](erd.svg) | The diagram, as a picture | **Attach to the email.** An SVG opens in any browser and stays sharp at any zoom. |
| `docs/erd.mjs` | The generator | Regenerating after a migration |
| This file | Mermaid source and plain text | Pasting into a tool or a plain-text email |

Regenerate the picture after a schema change:

```bash
node docs/erd.mjs
```

The generator reads the model in `docs/erd.mjs`, not the database: the
migrations are the source of truth, and the model mirrors them. It refuses
to write a diagram whose boxes overlap or whose relationship lines cross a
table, because a picture that lies is worse than no picture.

---

## Plain text: for a plain-text email

```
users
├─ actor_id ─────────────────► audit_log  (append-only)
├─ created_by ───────────────► search_queries
│  └─ query_id ─────────────────► article_impressions
│     └─ article_id ───────────────► articles
├─ user_id ──────────────────► user_client_access
│  └─ client_id ────────────────► clients
│     └─ id ───────────────────────► projects
└─ created_by ───────────────► articles

articles
├─ client_id ────────────────► clients
├─ project_id ───────────────► projects
├─ id ───────────────────────► article_code_blocks
├─ id ───────────────────────► attachments
├─ id ───────────────────────► verifications
├─ id ───────────────────────► comments
├─ id ───────────────────────► article_revisions
├─ id ───────────────────────► bookmarks
├─ id ───────────────────────► article_views
├─ id ───────────────────────► article_tags
│  └─ tag_id ───────────────────► tags
│     ├─ canonical_tag_id ─────────► tag_aliases
│     └─ canonical_tag_id ─────────► tag_similarity_ignores
├─ duplicate_of_id ──────────► articles  (itself)
└─ superseded_by_id ─────────► articles  (itself)
```

---

## Mermaid: for a tool that renders it

Paste into [mermaid.live](https://mermaid.live), GitHub, Notion, or any
Mermaid-aware mail client.

```mermaid
erDiagram
    users {
        uuid id PK
        text keycloak_sub UK
        text email UK
        text role
        text identity_role
        text role_override
        boolean is_active
    }
    clients {
        uuid id PK
        text slug UK
        text name
        boolean is_active
    }
    projects {
        uuid id PK
        uuid client_id FK
        text slug
        text name
        text status
    }
    user_client_access {
        uuid user_id PK,FK
        uuid client_id PK,FK
        text source
    }
    articles {
        uuid id PK
        text slug UK
        text title
        text symptom
        text error_signature
        text error_fingerprint
        text root_cause
        text solution_md
        tsvector prose_tsv
        tsvector code_tsv
        data_classification classification
        uuid client_id FK
        uuid project_id FK
        text version_scope
        article_status status
        uuid duplicate_of_id FK
        uuid superseded_by_id FK
        uuid created_by FK
    }
    article_code_blocks {
        uuid id PK
        uuid article_id FK
        int position
        text language
        text content
    }
    attachments {
        uuid id PK
        uuid article_id FK
        text filename
        text storage_key UK
        data_classification classification
    }
    verifications {
        uuid id PK
        uuid article_id FK
        uuid created_by FK
        verification_outcome outcome
    }
    comments {
        uuid id PK
        uuid article_id FK
        uuid parent_id FK
        text body_md
    }
    article_revisions {
        uuid id PK
        uuid article_id FK
        int revision
        jsonb snapshot
    }
    bookmarks {
        uuid created_by PK,FK
        uuid article_id PK,FK
    }
    article_views {
        uuid id PK
        uuid article_id FK
        uuid user_id FK
        timestamptz viewed_hour
    }
    tags {
        uuid id PK
        text slug UK
        text display_name
        tag_kind kind
        boolean is_canonical
    }
    article_tags {
        uuid article_id PK,FK
        uuid tag_id PK,FK
        text source
    }
    tag_aliases {
        text alias_slug PK
        uuid canonical_tag_id FK
    }
    tag_similarity_ignores {
        uuid tag_id PK,FK
        uuid canonical_tag_id PK,FK
    }
    search_queries {
        uuid id PK
        uuid created_by FK
        text raw_query
        text normalized_query
        int result_count
    }
    article_impressions {
        uuid query_id PK,FK
        uuid article_id PK,FK
        int position
        boolean clicked
    }
    audit_log {
        bigint id PK
        uuid actor_id FK
        text action
        text entity_type
        jsonb meta
    }

    users    ||--o{ user_client_access     : "holds"
    clients  ||--o{ user_client_access     : "granted to"
    clients  ||--o{ projects               : "owns"
    clients  ||--o{ articles               : "attributes"
    projects ||--o{ articles               : "attributes"
    users    ||--o{ articles               : "writes"
    users    ||--o{ audit_log              : "acts"
    articles ||--o{ article_code_blocks    : "contains"
    articles ||--o{ attachments            : "has"
    articles ||--o{ verifications          : "verified by"
    articles ||--o{ comments               : "discussed in"
    articles ||--o{ article_revisions      : "snapshotted in"
    articles ||--o{ bookmarks              : "bookmarked by"
    articles ||--o{ article_views          : "read by"
    articles ||--o{ article_tags           : "filed under"
    tags     ||--o{ article_tags           : "labels"
    tags     ||--o{ tag_aliases            : "canonical for"
    tags     ||--o{ tag_similarity_ignores : "compared to"
    search_queries ||--o{ article_impressions : "returned"
    articles ||--o{ article_impressions    : "shown for"
    articles ||--o{ articles               : "duplicate of / superseded by"
    comments ||--o{ comments               : "replies to"
```

---

## What the diagram does not show

- **The six audit columns.** Every table carries `created_at`, `created_by`,
  `updated_at`, `updated_by`, `deleted_at`, `deleted_by`, except
  `audit_log`, which is append-only and the database refuses to update or
  delete a row of it.
- **The indexes.** Ten on `articles` alone, including the two GIN indexes
  over the generated `tsvector` columns and the trigram indexes over the
  title and the error signature. They are listed in
  [SCHEMA.md](SCHEMA.md#indexes).
- **The Row Level Security policies.** One per table, split by command rather
  than one `FOR ALL`. See [SCHEMA.md](SCHEMA.md#row-level-security).
- **The soft deletes.** A deleted row is kept, stamped, and hidden from
  every read by the application rather than by the policy.
- **`user_client_access` is the one table where the subject and the actor
  are different people**: `user_id` is the person the grant is for, and
  `created_by` is the administrator who granted it.

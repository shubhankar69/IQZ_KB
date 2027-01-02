# The API

The REST surface of the knowledge base: what it is, how it is
authenticated, what it answers, and where the machine-readable
specification is.

The specification is **generated**, not written by hand. It is built from
the running application by the same code that serves the Swagger UI, so
it cannot describe an API that is not the one there.

| | |
|---|---|
| The specification | [openapi.json](openapi.json) — OpenAPI 3.0.0 |
| The browsable version | http://localhost:3000/api/docs |
| The raw JSON the page uses | http://localhost:3000/api/docs-json |

Regenerate and check it (from `backend/`):

```
npm run openapi           # write docs/openapi.json
npm run validate:openapi  # check it for gaps, duplicates and dangling references
npm run verify:openapi    # drive the Swagger UI in a browser
```

The Swagger UI is a development convenience. It is not mounted in
production: the page would publish the whole surface of the API to
anybody who could reach the service.

---

## Authentication

Every route is authenticated unless it says otherwise. The guards are
registered globally, so a route cannot be added without authentication
by forgetting a decorator.

| Scheme | Header | Used by |
|---|---|---|
| `bearer` | `Authorization: Bearer <token>` | Every route except the three public ones |
| `session` | `Cookie: iqz-kb-session=…` | `POST /auth/session/refresh` and `POST /auth/session/logout` |

The three public routes are `GET /health`, `GET /health/ready` and
`POST /auth/session`. The health routes are called by the deployment
rather than by a caller, and the sign-in has to be reachable before
anybody has a token.

**The role is re-asserted on every request.** The token carries a role,
but the API resolves the principal from the database on each request, so
a role change or a revoked client grant takes effect at once rather than
at the next sign-in.

**The roles are `admin`, `editor`, `developer` and `viewer`.** A route
with no role requirement is open to any signed-in user. The required
roles are named in each operation's description.

**The SPA holds the access token in memory; the refresh token lives in
an HttpOnly cookie.** The cookie is scoped to `/api/auth` and no script
in the origin can read it.

---

## The conventions

### Status codes

Nothing overrides the framework's defaults, so the code follows the
method:

| Method | Code |
|---|---|
| `GET`, `PATCH`, `DELETE` | `200` |
| `POST` | `201` |

A `POST` that records something rather than returning it answers `201`
with `{"ok": true}`.

### Errors

Every failure answers with the same body: the status, the message, and
the short form of the status.

```json
{ "message": "Article not found", "error": "Not Found", "statusCode": 404 }
```

A request that failed validation answers with **one message per failed
rule**, in an array, and the rules that say the value must not be null
come first because that is the one that is actually wrong.

```json
{
  "message": [
    "title must be shorter than or equal to 300 characters",
    "title must be a string"
  ],
  "error": "Bad Request",
  "statusCode": 400
}
```

A rate-limit refusal has no `error` field, because it is not raised
through one of the framework's named exceptions:

```json
{ "message": "Too many requests. Try again in a moment.", "statusCode": 429 }
```

`npm run verify:errors` prints the real bodies from a running API
against these shapes.

### Pagination

Most list endpoints answer with a **bare array**. There is no envelope
and no total, so a client that needs to know whether there is more asks
for one page further than the last one it got.

| Parameter | Meaning | Default | Cap |
|---|---|---|---|
| `limit` | How many rows | 50 | 200 |
| `offset` | How many rows to skip | 0 | 100 000 |

`GET /admin/audit-log` and `GET /articles/{id}/comments` are the exceptions:
they answer with a page object. The audit log carries `entries`, `total`,
`limit` and `offset`; the comment thread carries `comments`, `total`,
`hasEarlier` and `hasLater`. The thread is paged from the newest comment
backwards, so the default page is the one a reader came for.

`GET /search` pages by number rather than by offset: `page`, from 1,
capped at 50. A page past the cap is clamped to it.

### Filtering and sorting

Filtering is per endpoint and named in each operation's description. The
values that come from a closed vocabulary (an article's status, an
audit action, an audit entity type) are refused with a `400` when they
are not in it, and a uuid that is not a uuid is refused the same way.

There is **no sorting parameter** anywhere in the API. The lists are
ordered by the database, and the search is ranked by its own formula:
text relevance first, with an exact fingerprint match, the verification
rate, recency and popularity behind it.

### Dates and times

Every date and time is an ISO 8601 instant in UTC, with milliseconds:
`2026-01-15T10:30:00.000Z`.

### Files

The bytes of a file never travel through this API.

1. `POST /attachments/upload-intent` answers with a signed URL and the
   headers the upload has to carry.
2. The browser puts the file into storage itself.
3. `POST /attachments/{id}/complete` reports that it has done so, and
   the object is checked against the size that was declared.
4. `POST /attachments/{id}/extracted-text` stores the text the browser
   read out of a textual file, so that the logs stay searchable.
5. `GET /attachments/{id}/download` answers with a signed URL for the
   file.

A file whose classification is stricter than its article's needs an
explicit reveal, and the reveal is written to the audit log.

### Limits

Every request is counted twice: once against the allowance of the route
it used, and once against the caller's overall allowance. A refusal is
a `429` with a `Retry-After` header. The numbers are read from the
environment, so a deployment states them there.

A request whose bearer token is refused is counted as well, per address:
a refused credential names no user, so there is nothing else to count it
against, and verifying one costs a signature the server would rather not
pay. Past the allowance the request is refused with a `429` and a
`Retry-After` before the signature is verified. An expired token and a
deactivated user are ordinary events and are not counted.

---

## The routes

72 operations across 13 groups. `GET`, `PATCH` and `DELETE` answer
`200`; `POST` answers `201`.

### Articles — 14

| Route | What | Auth |
|---|---|---|
| `GET /articles` | List articles | Bearer |
| `POST /articles` | Write an article | Bearer |
| `GET /articles/{idOrSlug}` | Read an article | Bearer |
| `PATCH /articles/{id}` | Edit an article | Bearer |
| `DELETE /articles/{id}` | Delete an article | Bearer |
| `GET /articles/{id}/revisions` | Read an article's revision history | Bearer |
| `GET /articles/{idOrSlug}/related` | List the articles related to one article | Bearer |
| `POST /articles/{id}/view` | Record that an article was opened | Bearer |
| `POST /articles/{id}/publish` | Publish an article | Bearer |
| `POST /articles/{id}/outdated` | Mark an article outdated | Bearer |
| `POST /articles/{id}/current` | Mark an article current again | Bearer |
| `POST /articles/{id}/archive` | Archive an article | Bearer |
| `POST /articles/{id}/restore` | Restore an archived article | Bearer |
| `POST /articles/duplicate-check` | Check whether an article has been written already | Bearer |

### Tags — 12

| Route | What | Auth |
|---|---|---|
| `GET /tags` | List the tags | Bearer |
| `POST /tags` | Create a tag | Bearer |
| `GET /tags/near-duplicates` | List the free-form tags that resemble a canonical one | Bearer |
| `GET /tags/near-duplicates/ignored` | List the pairs a curator has decided to leave alone | Bearer |
| `POST /tags/near-duplicates/ignore` | Record that a pair is not worth merging | Bearer |
| `DELETE /tags/near-duplicates/ignore` | Take a pair back off the ignored list | Bearer |
| `POST /tags/detect` | Find the tags in a block of text | Bearer |
| `POST /tags/merge` | Merge one tag into another | Bearer |
| `GET /tags/{id}` | Read one tag | Bearer |
| `PATCH /tags/{id}` | Edit a tag | Bearer |
| `DELETE /tags/{id}` | Delete a tag | Bearer |
| `POST /tags/{id}/promote` | Promote a free-form tag | Bearer |

### Clients — 5, and Projects — 6

| Route | What | Auth |
|---|---|---|
| `GET /clients` | List the clients | Bearer |
| `POST /clients` | Create a client | Bearer |
| `GET /clients/{id}` | Read one client | Bearer |
| `PATCH /clients/{id}` | Edit a client | Bearer |
| `DELETE /clients/{id}` | Remove a client | Bearer |
| `GET /clients/projects` | List every project | Bearer |
| `POST /clients/projects` | Create a project | Bearer |
| `GET /clients/{id}/projects` | List the projects of one client | Bearer |
| `GET /clients/projects/{id}` | Read one project | Bearer |
| `PATCH /clients/projects/{id}` | Edit a project | Bearer |
| `DELETE /clients/projects/{id}` | Remove a project | Bearer |

### Feedback — 9

| Route | What | Auth |
|---|---|---|
| `POST /articles/{id}/verifications` | Say whether the fix worked | Bearer |
| `GET /articles/{id}/verifications` | Read what the readers said about the fix | Bearer |
| `GET /articles/{id}/comments` | Read a page of the thread on an article | Bearer |
| `POST /articles/{id}/comments` | Add a comment to an article | Bearer |
| `DELETE /articles/{id}/comments/{commentId}` | Take a comment off the thread | Bearer |
| `POST /articles/{id}/bookmark` | Bookmark an article | Bearer |
| `DELETE /articles/{id}/bookmark` | Remove an article from the caller's bookmarks | Bearer |
| `GET /me/bookmarks` | List the caller's bookmarks | Bearer |
| `POST /articles/{id}/click` | Record that an article was opened from a search result | Bearer |

### Attachments — 5

| Route | What | Auth |
|---|---|---|
| `POST /attachments/upload-intent` | Ask for a place to put a file | Bearer |
| `POST /attachments/{id}/complete` | Report that an upload finished | Bearer |
| `POST /attachments/{id}/extracted-text` | Store the text extracted from a file | Bearer |
| `GET /attachments/{id}/download` | Ask for a URL to download a file from | Bearer |
| `DELETE /attachments/{id}` | Remove an attachment | Bearer |

### Admin — 8

Every route here changes who can do what, so all of them need the
`admin` role.

| Route | What |
|---|---|
| `GET /admin/users` | List the users |
| `GET /admin/users/{id}` | Read one user |
| `PATCH /admin/users/{id}` | Change a user |
| `GET /admin/client-access` | List the client access grants |
| `POST /admin/client-access` | Grant a user access to a client |
| `DELETE /admin/client-access` | Revoke a user's access to a client |
| `GET /admin/clients` | List every client, including the retired ones |
| `GET /admin/audit-log` | Read the audit log |

### Analytics — 8, and Browse — 2, and Search — 1

| Route | What | Auth |
|---|---|---|
| `GET /dashboard/summary` | The numbers at the top of the dashboard | Bearer |
| `GET /dashboard/timeseries` | The dashboard series, one point per bucket | Bearer |
| `GET /dashboard/readership` | The articles people read | Bearer |
| `GET /dashboard/contributors` | The people who published the most articles, over the window | Bearer |
| `GET /dashboard/article-health` | The articles that need somebody to look at them | Bearer |
| `GET /dashboard/unmet-demand` | List the questions the knowledge base failed to answer | Bearer |
| `GET /dashboard/coverage` | List the tags the knowledge base is thin on | Bearer |
| `GET /me/searches` | List the signed-in user's recent searches | Bearer |
| `GET /browse` | Read the shape of the knowledge base | Bearer |
| `GET /browse/articles` | List the articles in one group | Bearer |
| `GET /search` | Search the knowledge base | Bearer |

The dashboard routes take two optional query parameters. `range` is
the window the figures are measured over: `30d`, `90d` or `12m`, and
`30d` is the default. `bucket` is how wide one point of a series is:
`day` or `month`, and it is derived from the range when it is absent.
A value that is not one of the two lists is refused rather than
rounded to the nearest one that exists.

`GET /dashboard/contributors` answers with the people who published
the most in the window, and the counts line up with the buckets of
that window, so the answer says who published the most and when.

Whose rows the figures cover is decided by the read rules. An
administrator sees every row and everybody else sees their own, and
the `scope` field of the summary and the timeseries says which of the
two the answer is.

`GET /dashboard/coverage` counts the articles the caller may see, so
the tags it lists describe the same corpus as the rest of the
dashboard: a curator's counts are of the whole base and a reader's
are of the part their grants reach. A tag whose articles are all out
of the caller's reach is still listed, with nothing under it, because
a thin tag is a gap in the knowledge base whatever the reader happens
to be granted.

### Auth — 4, and Health — 2, and Metrics — 1

| Route | What | Auth |
|---|---|---|
| `GET /auth/me` | Read the signed-in user | Bearer |
| `POST /auth/session` | Sign in | — |
| `POST /auth/session/refresh` | Refresh the access token | Cookie |
| `POST /auth/session/logout` | Sign out | Cookie |
| `GET /health` | Liveness | — |
| `GET /health/ready` | Readiness | — |
| `GET /metrics` | Read the counters | Bearer (admin) |

`GET /metrics` answers in the Prometheus text format, not JSON.
`GET /health/ready` answers `503` with `{"status": "degraded"}` when the
database cannot be reached.

---

## How the documentation is kept in step with the code

**The schemas are classes, not types.** The request and response bodies
are described by classes in `backend/src/`, and the classes carry
`@ApiProperty()` next to the validators that enforce the same rules.
The length in a schema and the length in a `MaxLength` are written in
the same place.

**The response classes declare `implements` against the shared
interface they mirror.** The types in `src/shared` are where the
shapes are written down once, for the SPA as well as for the API. The
classes in the API mirror them and the compiler refuses the build if a
field is renamed in one place and not the other. The documentation is
therefore checked by the same build that checks the code.

**The specification is generated from the running application.**
`npm run openapi` builds the document with the same builder the server
uses, so the page at `/api/docs` and the file at `docs/openapi.json`
cannot disagree, and neither can disagree with the routes.

**`npm run validate:openapi` checks the result** for the things a
generated document can still get wrong: an operation with no description
or no identifier, two operations with the same identifier, a response
with no schema, a reference to a schema that is not there, a security
requirement naming a scheme the document does not define.

**`npm run verify:openapi` opens the page in a browser** and checks that
the operations are listed, that the Authorize dialog offers both
schemes, and that expanding an operation shows its request body and its
responses.

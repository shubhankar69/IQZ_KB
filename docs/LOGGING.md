# Logging

How the application records what happened, and where each kind of record
is kept.

The design follows the [OWASP Logging Cheat
Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html):
the events that matter for security are recorded, the records carry the
attributes that make them useful, the records do not carry anything that
should not be kept, and the records cannot be edited afterwards.

## The two places a record is kept

There are two, and they answer different questions.

| | The log | The audit log |
|---|---|---|
| Where | stdout, collected by the runtime | the `audit_log` table |
| Shape | structured JSON, one record per line | one row per action |
| Who may write | the application | the application, through `AuditService` |
| Who may read | whoever the runtime's log store lets read | an administrator, and only an administrator |
| Can it be edited | by whoever holds the log store | no: the grants are revoked and a trigger refuses |
| What it is for | detection: what is happening now | evidence: what happened, and who did it |
| How long | as long as the log store keeps it | `AUDIT_RETENTION_DAYS`, three years by default |

A security event goes to both when it is rare and matters: a sign-in, a
sign-out, a refusal, a read of the audit log. It goes to the log alone
when it is volume by nature: a failed sign-in, a rate-limited request.

The reason is that the two destinations have different properties. The
log is cheap, is written whether the action succeeded or not, and is
where an alert is raised from. The audit log is durable, cannot be
edited, and is read by people who have to be able to say what happened.
A table that a caller can fill in bulk is not evidence, so the events
that a caller can produce in bulk are capped and counted rather than
written.

## What a record looks like

Every line has the same fields, whatever wrote it:

```json
{"level":"warn","time":"2026-12-23T10:32:01.051Z","service":"iqz-kb-api",
 "env":"production","request_id":"3ba041f4-9d00-4661-a087-37439aad3296",
 "type":"security","event":"auth.denied","outcome":"denied","reason":"role_not_permitted",
 "actor_id":"b7b738b9-5da7-7fba-a381-aec0cc3d612f","source_ip":"10.0.0.1",
 "method":"GET","route":"/api/admin/users","required_roles":["admin"],
 "bucket":null,"tracker":null,"limit":null,"window_seconds":null}
```

- `time` is UTC and in a format a machine can read. The local time of the
  machine that wrote the line is not usable: two machines in two zones
  write two different times for the same moment.
- `service` and `env` are on every line, because a log that does not say
  which service wrote it cannot be read when there is more than one.
- `request_id` ties a line to the request it belongs to, and to the row
  in the audit log that the same request produced.
- `event` is a code from a closed vocabulary, not a sentence. It is what
  an alert is written against.
- `outcome` says whether it was allowed.
- `type` is `security` on the security events, and is absent on the rest.
- `actor_id`, `source_ip` and `route` say who and where and what.
- `method` says which operation, where the route alone does not: the
  route `/api/articles/:id` is a read and a write and a delete.
- `reason` says why, from a closed vocabulary. It is never a message
  from somewhere else, because a message from somewhere else is a
  sentence that can carry anything.

The route is the route as it was matched, never the path as it arrived.
A path carries whatever the caller typed. One shape is used for every
record: the request line, the refusals a guard wrote, the error a filter
wrote and the label on the request counter all say the same thing the
same way, so a reader does not have to know which convention a line
follows. The route and the method together name the operation. See
`routeOf` in `apps/api/src/common/logging/route.ts`.

## The events

A name is a domain and a thing that happened, lowercase and dotted:
`auth.login_failed`, `ratelimit.exceeded`, `http.request`. The domain is
the part of the system the event is about, and the rest says what
happened in it.

The six security events are named by the vocabulary the audit log shares
with them, so one list filters both: `auth.login`, `auth.logout`,
`auth.denied` and `audit.read` are actions in
`packages/shared/src/audit.ts`, and they are the same actions here.

| Event | Where it is written | Why |
|---|---|---|
| `auth.login` | log and audit log | a sign-in |
| `auth.logout` | log and audit log | a sign-out |
| `auth.denied` | log and audit log | a request refused: the caller does not hold the role, or the application refused it, with the reason |
| `audit.read` | log and audit log | the audit log being read |
| `auth.login_failed` | log | a token that was refused, with the reason: missing header, malformed, expired, wrong issuer, wrong audience, deactivated, deleted |
| `ratelimit.exceeded` | log | a caller held back, with the bucket, the limit and the window |
| `http.request` | log | one per request, with the status, the time it took, the actor and the address |
| `http.request_failed` | log | an error the application did not expect, with the request it happened on |
| `user.provisioned` | log | a user the identity provider asserted, recorded the first time |
| `audit.write_failed` | log | the audit row was not written, so the record was not made |
| `audit.write_suppressed` | log | a refusal the volume cap turned away, with the count |
| `audit.purged` | log | the audit rows that aged out were removed, and how many |
| `audit.purge_failed` | log | the sweep could not run |
| `search.query_redacted` | log | a search carried something that was scrubbed on the way in |
| `search.query_not_fully_redacted` | log | the redaction patterns are falling behind what people paste |
| `search.not_recorded` | log | the search was answered, but the analytics write failed |
| `search.analytics_purged` | log | the search analytics that aged out were removed |
| `search.analytics_purge_failed` | log | the sweep could not run |
| `session.revocation_failed` | log | the refresh token could not be revoked |
| `session.revocation_refused` | log | the identity provider refused the revocation |
| `article.view_not_recorded` | log | the impression was not counted |
| `attachment.object_not_removed` | log | the stored object was left behind |
| `db.pool_error` | log | the connection pool reported an error |
| `health.readiness_failed` | log | the readiness check could not reach the database, with the reason |
| `service.started` | log | the process is serving |
| `api.docs_enabled` | log | the API documentation is published |

A refusal is written to the audit log only while it is still evidence.
Ten refusals per caller per minute go through; after that they are
counted and written to the log alone, because a table a caller can fill
in bulk is not a record. See `DURABLE_REFUSALS_PER_MINUTE` in
`apps/api/src/common/security-audit-logger.service.ts`.

The reasons a request is refused with are a closed list:
`role_not_permitted`, `no_principal`, `origin_not_allowed`,
`not_the_author_or_editor`, `only_an_editor_may_de_escalate` and
`restricted_content_not_revealed`. They live in
`apps/api/src/common/refusal.ts`, and the reason travels with the answer
rather than being written at the throw site, so a refusal made inside a
service is recorded with the request that caused it.

The refusals are the ones that were missing. A `401`, a `403` and a `429`
used to produce no output at all: the framework's filter logs the errors
it does not recognise and swallows the ones an application made on
purpose, so a caller trying the API over and over left no trace.

## What never reaches a record

- **Credentials.** The redaction list in `apps/api/src/logger/redaction.ts`
  is applied by the logger itself, so it applies to every path into the
  log rather than to the paths somebody remembered. The header paths are
  exact, and the credential paths cover the top level of a record and
  three levels down, which is as deep as a record goes: the application
  writes flat records, and the only nesting is a body a caller put in.
  The library matches one path segment per wildcard and has none that
  matches any depth, so the depth is written out one path at a time, and
  `apps/api/src/logger/redaction.spec.ts` is what says so.
- **The query string and the headers.** The request is written by a
  custom serialiser that keeps the method and the path and nothing else.
  A header is where a credential nobody thought to redact would be, and
  a query string is whatever the caller typed.
- **Email addresses.** The user is identified by its id, which is what
  every other table refers to it by, the audit log included. A row names
  the user by id and says what changed; the address the console shows
  comes from the users table, not from a record.
- **SQL.** A database error is reduced to its code and a short message.
  The statement that failed, the row that caused it and the schema are
  dropped: `describeDatabaseError` in
  `apps/api/src/common/logging/sanitize.ts`.
- **Stack traces in production.** The stack says where the application
  is installed. It is written outside production and not inside it.
- **Control characters.** A value that carries a newline could forge a
  line. `sanitizeLogText` turns them into spaces and cuts the value to a
  length a line can carry.
- **The raw text of a search.** The text a user pasted into the search
  box is scrubbed before it is stored, because the product is built
  around pasting stack traces and a stack trace carries a connection
  string. See `apps/api/src/common/logging/redact-secrets.ts`.

## The configuration

| Variable | Default | What it does |
|---|---|---|
| `LOG_LEVEL` | `info` in production, `debug` elsewhere | the lowest level that is written |
| `LOG_PRETTY` | `true` in development, `false` elsewhere | the form a person reads rather than the form a collector parses |
| `AUDIT_RETENTION_DAYS` | `1095` | how long the audit log is kept |

`LOG_LEVEL` matters more than it looks. The framework's default is
every level at once, so a deployment that says nothing gets the
framework's debug output in production, and a deployment that wants to
quieten it has no way to.

## Where the records go

The application writes to stdout. It does not write to a file and it does
not talk to a collector: whatever runs the process decides where the
output goes. That is deliberate, because a process that cannot log
because its log destination is down is a process nobody can diagnose.

Under Docker, the runtime's `json-file` driver collects the output and
rotates it at 10 MB with five files kept. The cap is set in
`infra/docker/docker-compose.yml` and it applies to every service in it.
Without the cap, the driver writes to the node filesystem and nothing
rotates it, so a container that talks for long enough fills the disk it
is on.

## The health of the service

| Route | Who may call it | What it says |
|---|---|---|
| `GET /api/health` | anyone | the process is running. It touches nothing, because a liveness check that depends on the database takes the fleet down when the database has a bad minute |
| `GET /api/health/ready` | anyone | the database can be reached. It is public because a process that cannot reach the database cannot serve anything and should be taken out of rotation before it is asked to |
| `GET /api/metrics` | an administrator | the counters, in the Prometheus text format |

The readiness route answers `200` when the database can be reached and
`503` when it cannot, and a failure is written to the log as
`health.readiness_failed` with the reason, which is either
`database_unreachable` or `timeout`. The two are not the same outage: one
is the database, the other is the path to it, and that is often the
network or the pool rather than the server. The answer used to be `200`
with a body saying `degraded`, which said nothing an orchestrator could
act on: the process kept being sent work it could not do, and the outage
left no trace at all.

The two health routes are called by the deployment rather than by a
caller, so they have a rate limit of their own (`RATE_LIMIT_HEALTH`) and
are not counted against the allowance of whoever is behind the same
address. A refusal on a health route is read as "not ready", so a fleet
whose own probes had exhausted the ordinary allowance would take itself
out of rotation, which is the wrong way round. The allowance is a bound
rather than the absence of one, because the readiness route asks the
database a question.

The counters are `iqz_http_requests_total`, by method, route and status;
`iqz_http_request_duration_ms`, as a sum and a count;
`iqz_process_uptime_seconds`; `iqz_security_events_total`, one series for
each security event, by event and by outcome;
`iqz_audit_write_failures_total`, the audit rows that were not written;
`iqz_audit_writes_suppressed_total`, the refusals the volume cap turned
away; `iqz_health_readiness_failures_total`, the readiness checks that
failed, by reason; and `iqz_search_queries_redacted_total` with
`iqz_search_queries_unredacted_total`, the searches that carried
something that was scrubbed and the searches that still carried
something.

The counters are per process, and a deployment with more than one
process sums them, which is what a collector does with the format
anyway. The labels on the security events are from closed vocabularies,
six events and three outcomes, so the number of series is bounded
however many requests are made.

## What an alert should watch for

- `auth.login_failed` by reason, over a window: a burst of `expired_token` is
  a stale session, a burst of `invalid_signature` is somebody trying
  tokens.
- `auth.denied` by actor: a caller with the wrong role trying the admin
  console.
- `ratelimit.exceeded` by tracker: a caller being held back.
- `audit.write_failed`: the evidence is not being written, and
  the log is the only place it was going to be.
- `audit.write_suppressed`: a caller is being held back from the audit
  log by the volume cap, which is a refusal nobody will be told about.
- `search.query_not_fully_redacted`: the redaction patterns are falling
  behind what people paste.
- `health.readiness_failed`: the service cannot reach the database, so it
  is being taken out of rotation. The reason says whether the database
  refused or the check timed out.
- The absence of records altogether: a logger that has stopped is
  indistinguishable from a service that has stopped.

## The scripts

The scripts in `apps/api/scripts/` are the ones that create and remove
rows and that change a realm. They are the most likely of anything in
the repository to be run against an environment that is not a development
one, and their output is the most likely to end up in a build log that
somebody else can read.

So two rules, in `apps/api/scripts/lib/guard.js`:

- **A script refuses to run against a production environment.** It says
  so and exits.
- **A script prints summaries rather than contents.** An article body, a
  comment, a realm group list, a cookie name and an email address are
  all things the scripts used to print in full, and all of them are
  things that do not belong in a log somebody else may read.

`npm run users` prints a summary of the realm. Pass `--detail` for one
line per user, which is refused against a production realm.

## The audit log

The audit log is append-only, and that is enforced rather than assumed:

- The application role holds `INSERT` and `SELECT` and nothing else.
  `UPDATE` and `DELETE` are revoked (migration 011).
- A trigger refuses an `UPDATE` or a `DELETE` even if the grant is
  restored, so a later blanket grant cannot reopen it.
- The table is behind Row Level Security (migration 025), so a row is
  visible only to a transaction whose user is an administrator. The
  application layer said this already; now the database says it too.
- The rows are removed by a `SECURITY DEFINER` function after
  `AUDIT_RETENTION_DAYS`, and the removal is written to the log
  (migration 026).

One thing to know before writing to the table: an `INSERT ... RETURNING`
applies the SELECT policy to the row it returns, so an insert that asks
for the id back fails for every caller that is not an administrator.
`AuditService` inserts and executes, and must not start to return
anything.

A privilege change the identity provider makes is recorded the same way
one an administrator makes: the row names the user, what changed and
where the change came from, and the actor is left empty, because nobody
did it by hand. The two are the grants that the reconciliation writes on
every sign-in and the role that comes with the token.

Every write is the safe one. `AuditService.recordSafely` catches a
failure, writes it down as `audit.write_failed` and counts it. The
action was applied either way: a row that was not written is a hole in
the evidence, not a failure of the action, and a caller who is told
their action failed will try it again against a change that has already
happened.

A read of a record is recorded the same way. The unmet-demand
dashboard shows an administrator the search text of everybody who has
used the system, because the policy admits an administrator to every
row, and the row that says who read it is written when it happens. A
developer sees only their own rows, so nothing is written for them: a
person reading their own history is not a privileged act, and a table
full of those rows would be noise.

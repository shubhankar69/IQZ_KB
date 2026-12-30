# The Prisma port

How the data layer is written now, and the traps that come with it.

The application used to talk to Postgres through Kysely, with the schema
managed by Knex. Both are gone. The schema is now Prisma's, described in
`prisma/schema.prisma` and changed with Prisma Migrate, and the queries go
through the Prisma client.

This file is the guide for writing a repository. It is short on purpose:
the rules that are easy to get wrong are the ones that are written down.

## The shape of a repository

```ts
import { Injectable } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { withUser } from '../../db/database';

@Injectable()
export class ArticleRepository {
  constructor(private readonly db: PrismaClient) {}

  async findById(user: AuthenticatedUser, id: string): Promise<ArticleSelect | undefined> {
    const row = await withUser(this.db, user.id, (tx) =>
      tx.articles.findFirst({ where: { deleted_at: null, id } }),
    );

    return row ?? undefined;
  }
}
```

`withUser` opens a transaction, sets `app.user_id` on it, and hands the
callback the transaction. Every query the callback makes runs on that one
connection, which is what makes the setting mean anything.

**The row type is `ArticleSelect` and the answer is `undefined`, not
`null`.** Prisma returns `null` for a row that is not there; the rest of
the application was written against `undefined`, so the repository
converts. `row ?? undefined` at the end of the method does it.

## The translations

| Kysely | Prisma |
|---|---|
| `trx.selectFrom('t').selectAll().execute()` | `tx.t.findMany()` |
| `trx.selectFrom('t').selectAll().where(...).execute()` then `rows[0]` | `tx.t.findFirst({ where })` |
| `.where('a', 'is', null)` | `{ a: null }` |
| `.where('a', '=', v)` | `{ a: v }` |
| `.where('a', 'in', [v1, v2])` | `{ a: { in: [v1, v2] } }` |
| `.where('a', 'ilike', '%x%')` | `{ a: { contains: 'x', mode: 'insensitive' } }` |
| `.orderBy('a', 'desc')` | `orderBy: { a: 'desc' }` |
| `.limit(n)` / `.offset(n)` | `take: n` / `skip: n` |
| `.select(['a', 'b'])` | `select: { a: true, b: true }` |
| `.insertInto('t').values(v).returningAll()` | `tx.t.create({ data: v })` |
| `.updateTable('t').set(v).where(...)` | `tx.t.update({ where, data: v })` |
| `.deleteFrom('t').where(...)` | `tx.t.delete({ where })` |
| `sql\`...\`.execute(trx)` | `tx.$queryRaw\`...\`` |
| `sql\`...\`.execute(trx)` (no rows) | `tx.$executeRaw\`...\`` |
| `sql.raw(x)` | `Prisma.raw(x)` |
| `sql.join([a, b])` | `Prisma.join([a, b])` |
| `sql.val(x)` | `${x}` |

The table name is the model name, and the column name is the field name.
They are the same strings: `articles`, `created_at`, `user_client_access`.
That is deliberate, so a row read with Kysely and a row read with Prisma
have the same shape and the code above the repository did not change.

## The traps

### A raw query cannot be a condition

Prisma 7 does not accept a `Prisma.Sql` inside a `where`. It tries to
read it as a where input and fails:

```
Unknown argument `values`. Available options are marked with ?.
```

So a condition that is a function of two columns, such as
`similarity(a.title, b.title) > 0.3`, cannot be part of a typed query at
all. The whole query is written as raw SQL instead.

### The audit log must not return the row it wrote

`audit_log` has a read policy that admits administrators only. An
`INSERT ... RETURNING` applies the read policy to the row it returns, so
an insert that asked for the id back fails for every caller who is not an
administrator. `create` returns the row it made, so the audit service uses
`createMany`, which returns a count and nothing else.

### The error codes moved

A duplicate key arrives as `P2002`. A refusal from a Row Level Security
policy arrives as `P2039`, with the SQLSTATE in
`error.meta.driverAdapterError.cause.code`. `isUniqueViolation` and
`isInsufficientPrivilege` in `src/db/postgres-errors.ts` read both, and
every service that answers a reader in words goes through them.

### A stored generated column is not a default

`articles.prose_tsv`, `articles.code_tsv` and `articles.error_fragment`
are `GENERATED ALWAYS AS (...) STORED`. Prisma renders them as defaults,
which Postgres refuses, so the baseline migration creates them by hand.
Prisma cannot return them either, so no row type has them. The only code
that reads them reads them through raw SQL.

### A write that does not need the row back is `updateMany`

Prisma compiles `update` to `UPDATE ... RETURNING <every column>`, and
Postgres applies the table's **SELECT** policy to what a RETURNING gives
back. A row the caller may not read therefore returns nothing, which
Prisma turns into a `P2025`. That is not an `HttpException`, and neither
`isUniqueViolation` nor `isInsufficientPrivilege` matches it, so it is
answered with a 500 rather than with the refusal the caller should get.

The statement the application used to write had no RETURNING: it affected
the rows it matched, it reported nothing, and it did not fail when that
was zero of them. `updateMany` is that statement.

So a write that does not want the row back is `updateMany`, and a write
that does is `update`. The repositories that changed are the article, the
attachment, the admin user, the client-access and the identity ones.

### A timestamp is a wall clock, and the session decides

The pg adapter writes a timestamp as the wall clock of its UTC day, with
no offset on it, and Postgres reads that literal in the session's time
zone. In a session that is not UTC, the instant that lands on disk is not
the instant the application meant.

The error is invisible, because the same rule reads the value back and
hands over the wall clock again. The two mistakes cancel, and the value
on disk is the only thing that is wrong.

node-postgres did not have this problem: it sent the offset with the
value. The adapter does not, so `src/db/prisma.ts` sets the session to
UTC in the connection's startup options, and then the wall clock is the
right one.

### `Prisma.join` does not bind an array

A parameter that is an array is not one parameter. To pass a list of ids
to a function that takes `uuid[]`, build the array in SQL:

```ts
Prisma.sql`array[${Prisma.join(userIds)}]::uuid[]`
```

### The transaction timeout is five seconds by default

Prisma's default is short for the search and the analytics queries.
`withUser` sets it to thirty seconds, and ten seconds of waiting for a
connection.

## The schema, and the four things Prisma cannot say

`prisma/schema.prisma` was written by `prisma db pull` and then corrected
by hand in the places Prisma's model is narrower than the database.

1. **The 74 Row Level Security policies**, and the `ENABLE ROW LEVEL
   SECURITY` on the 20 tables they live on. Prisma models tables, not
   rules about who may read them.
2. **The 16 functions and the 3 triggers**, which the policies and the
   counters call.
3. **The three stored generated columns** on `articles` (`prose_tsv`,
   `code_tsv`, `error_fragment`). Prisma renders a stored generated
   column as a plain default, and Postgres refuses a default that names a
   column of its own row.
4. **The three CHECK constraints** on the users' role columns and on the
   tag-similarity table, and the 8 unique constraints, which the
   database has as constraints rather than as the plain unique indexes
   Prisma would write. A constraint is something an `ON CONFLICT ON
   CONSTRAINT` can name and an index is not.

The baseline migration, `prisma/migrations/0_init/migration.sql`, carries
all four. It was written by `scripts/build-baseline-migration.js`, which
generates it and then proves it: the script applies it to a fresh
database and diffs that against the database it was built from, across
the policies, the columns, the RLS flags, the indexes, the functions,
the triggers, the foreign keys, the constraints and the defaults. A
baseline that does not reproduce the schema is not written.

The defaults are taken from the catalogue rather than from Prisma's
rendering of them, because Postgres writes the same default in more than
one way. `now()` and `CURRENT_TIMESTAMP` are the same function, and the
schema has one of them on some columns and the other on others.

## The gate

`npm run check:schema` compares the live schema against a committed
snapshot, so a change to a migration that is not applied to the database
is caught. It reads the policies, the columns, the RLS flags, the
indexes, the functions, the triggers, the foreign keys, the constraints
and the defaults.

It runs in CI against a database that was migrated from scratch, so the
baseline has to reproduce the schema exactly, not merely closely. The
two things that are easy to get wrong are the ones the gate now sees: a
unique index where the schema has a unique constraint, and a default
written one way where the schema writes it another.

## The raw SQL that stays raw

Some queries have no Prisma equivalent and stay as SQL:

- The search query, which is a chain of seven common table expressions
  over the full-text and trigram indexes.
- The related-article query, which uses a lateral join and the
  `MATERIALIZED` hint.
- The analytics aggregate, which slices an array.
- The audit log's union across entity tables, which names its tables
  dynamically.

The rule is that a raw query names its columns. A `SELECT *` on the
articles table would bring back the two `tsvector` columns, which Prisma
cannot represent, so the column list is written out. The summary columns
are named once in `src/modules/articles/article.types.ts`.

## What the layer greps check

CI refuses a service that builds a query:

```bash
grep -rn 'selectFrom|insertInto|updateTable|deleteFrom' backend/src/modules --include='*.service.ts'
```

Prisma's equivalents are `findMany`, `create`, `update` and `delete`, and
the grep has been widened to cover them.

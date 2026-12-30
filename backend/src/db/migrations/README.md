# The knex migrations

These files are the history of the schema, and they are no longer what
runs.

The database was built by 32 knex migrations. Knex is gone: the schema is
now described in `prisma/schema.prisma` and changed with Prisma Migrate,
and the migration history is `prisma/migrations`.

These files are kept because they are the record of how the schema got
here. The baseline migration, `prisma/migrations/0_init/migration.sql`,
was generated from what they produce, and it was checked against them:
the two schemas are identical, table by table, policy by policy, index by
index.

**Nothing here runs.** There is no knex in the project any more, and
`npm run db:migrate` runs `prisma migrate deploy`.

The migration numbers are still referred to in the code and in the
documents, because they are how a rule is explained. "The policy on
`audit_log` restricts reading to an administrator (migration 025)" is
still true, and it is still migration 025 that says so.

The audit log's own appendix is here: the append-only trigger is in
migration 011, the retention functions are in 026, and the read policy
that made an `INSERT ... RETURNING` fail for a non-administrator is in
025. That last one is the reason the audit service writes with
`createMany` rather than `create`, and it is worth knowing about before
changing it.

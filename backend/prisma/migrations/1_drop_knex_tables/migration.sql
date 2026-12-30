-- The knex bookkeeping tables.
--
-- Knex is gone. Its two tables recorded which of the 32 knex migrations
-- had been applied, and Prisma Migrate keeps its own history in
-- `_prisma_migrations`. Nothing reads them any more.
--
-- This is a migration of its own rather than part of the baseline,
-- because the baseline is never run against a database that already
-- exists: it is marked as applied with `prisma migrate resolve`. This
-- one does run, and it is what actually removes the tables.
DROP TABLE IF EXISTS "knex_migrations";
DROP TABLE IF EXISTS "knex_migrations_lock";

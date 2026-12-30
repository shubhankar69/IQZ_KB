-- ---------------------------------------------------------------------------
-- IQZ KB: bootstrap against an EXISTING PostgreSQL instance.
--
-- Run this once, as a superuser (the `postgres` role):
--
--   psql -U postgres -h localhost -f infra/setup/postgres-bootstrap.sql
--
-- Why this exists
-- ---------------
-- The official PostgreSQL image's `postgres` role is a SUPERUSER. If the
-- application connected as it, every Row Level Security policy would be
-- bypassed (the table owner and a superuser both skip RLS), and client
-- isolation would depend entirely on application code. So the application
-- gets its own non-superuser role instead.
--
-- The three roles:
--
--   iqz_app       : the application at runtime. Owns nothing, is not a
--                   superuser, so every RLS policy applies to it.
--   iqz_identity  : the identity connection only. Carries BYPASSRLS because
--                   resolving a principal means reading and provisioning the
--                   user row before the app knows who the user is. Granted
--                   on the three identity tables only.
--   (postgres)    : migrations. Owns the schema. Bypasses RLS.
--
-- The application role is NOT a member of the identity role, so it cannot
-- escalate with SET ROLE.
--
-- This script is idempotent: safe to run more than once.
-- ---------------------------------------------------------------------------

-- The roles. The migrations create them too if they are missing, so this
-- block is belt-and-braces for the case where the database is set up before
-- the migrations have ever run.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'iqz_app') THEN
    CREATE ROLE iqz_app LOGIN PASSWORD 'iqz_app_dev';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'iqz_identity') THEN
    CREATE ROLE iqz_identity LOGIN PASSWORD 'iqz_identity_dev' BYPASSRLS;
  END IF;
END
$$;

-- The application database. CREATE DATABASE cannot run inside a transaction
-- block, so the existence check uses a psql \gexec one-liner.
SELECT 'CREATE DATABASE iqz_kb'
 WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'iqz_kb')\gexec

-- Grants on the tables themselves are applied by the migrations, which run
-- against the iqz_kb database. Schema-level USAGE is granted there too,
-- because the `public` schema is per-database and cannot be granted on
-- from a connection to a different one.
GRANT CONNECT ON DATABASE iqz_kb TO iqz_app;
GRANT CONNECT ON DATABASE iqz_kb TO iqz_identity;

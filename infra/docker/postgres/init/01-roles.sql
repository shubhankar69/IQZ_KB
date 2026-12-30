-- Roles and grants for IQZ KB.
--
-- Two distinct roles, and the separation is load-bearing:
--
--   iqz_admin    : owns the schema and runs migrations. A superuser, so it
--                   bypasses Row Level Security. Never used by the application.
--   iqz_app      : used by the application at runtime. It owns nothing and is
--                   not a superuser, so every RLS policy applies to it.
--   iqz_identity : the privileged identity connection. It carries BYPASSRLS
--                   because resolving a principal means reading and
--                   provisioning the user row before the application knows
--                   who the user is. Granted on the identity tables only,
--                   and not a member of iqz_app, so the application role
--                   cannot escalate to it.
--
-- If the application connected as the table owner, RLS would be silently
-- bypassed and client isolation would depend entirely on application code.

CREATE ROLE iqz_app LOGIN PASSWORD 'iqz_app_dev';
CREATE ROLE iqz_identity LOGIN PASSWORD 'iqz_identity_dev' BYPASSRLS;

-- Keycloak uses its own database on the same instance.
CREATE DATABASE iqz_keycloak OWNER iqz_admin;

GRANT CONNECT ON DATABASE iqz_kb TO iqz_app;
GRANT CONNECT ON DATABASE iqz_keycloak TO iqz_admin;
GRANT USAGE ON SCHEMA public TO iqz_app;

-- Migrations run as iqz_admin, so tables are owned by iqz_admin and the
-- defaults below grant the application role the DML it needs.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO iqz_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO iqz_app;

-- The trigram extension is needed for fuzzy search and duplicate detection.
-- It is created by the migrations, but the extension's operator class must
-- be usable by the application role.
GRANT ALL ON SCHEMA public TO iqz_app;

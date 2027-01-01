-- The two roles the application used to connect as.
--
-- The application ran on `iqz_app`, a role that owns nothing and is
-- granted on every table, and the sign-in path ran on `iqz_identity`, a
-- role granted on three. Both connections are one now: the application
-- runs on the superuser, and the read rules are in the application, in
-- `db/visibility.ts`, so the role does not have to filter anything.
--
-- So the roles are left over, and a left-over role is a way in that
-- nobody is watching: both can log in, both hold a password, and
-- `iqz_app` carries a default privilege that would hand it every table
-- created from here on. This migration takes the privileges away and
-- drops the roles.
--
-- They have to exist while this migration runs, because the migrations
-- before it granted to them: `npm run db:create` still creates them, and
-- a database built from the migrations needs them for the earlier ones.
-- After this migration there is nothing left of them.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('iqz_app', 'iqz_identity') LOOP
    /**
     * The default privileges.
     *
     * These are not a grant on a table that exists; they are a grant on
     * every table created from here on, and `DROP ROLE` refuses while
     * one is there. `iqz_app` held the tables and the sequences.
     */
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM %I',
      r.rolname
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I',
      r.rolname
    );
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I',
      r.rolname
    );

    /**
     * The grants themselves.
     *
     * The database, the schema, the tables, the sequences and the
     * functions. The functions are the ones the application calls, and
     * the application runs as the owner of them, so taking the grant
     * away changes nothing for it.
     */
    EXECUTE format('REVOKE ALL PRIVILEGES ON DATABASE %I FROM %I', current_database(), r.rolname);
    EXECUTE format('REVOKE ALL PRIVILEGES ON SCHEMA public FROM %I', r.rolname);
    EXECUTE format('REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM %I', r.rolname);
    EXECUTE format('REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM %I', r.rolname);
    EXECUTE format('REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM %I', r.rolname);
  END LOOP;
END
$$;

DROP ROLE IF EXISTS iqz_app;
DROP ROLE IF EXISTS iqz_identity;

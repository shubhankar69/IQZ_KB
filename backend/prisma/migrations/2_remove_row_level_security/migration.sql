-- Row Level Security, removed.
--
-- The read rules for clients, projects and articles used to live only in
-- policies, and the write rules lived with them. They live in the
-- application now: `backend/src/db/visibility.ts` holds the read rules,
-- the service layer holds the write rules, and the routes hold the role
-- guards. Every query that reads a client, a project or an article
-- carries the rules, and the routes that change something carry the
-- guards.
--
-- So the policies were a second copy of rules that are already enforced,
-- and a second copy is a copy that can drift. A policy that says one
-- thing and the application another is a rule that nobody is enforcing,
-- and nobody finds out. This migration drops every policy and switches
-- Row Level Security off on every table that had it, so the database
-- says what it is: a store of rows, and the application is the only
-- thing that decides who may read and write them.
--
-- The functions stay. The application calls them, and they are how the
-- application reaches what the policies used to filter:
-- `app_shared_article_ids()` opens the article a share link names,
-- `app_display_names()` gives an article its author, and the rest are
-- the counters and the purge functions. They are `SECURITY DEFINER`, so
-- they keep working with the policies gone.
--
-- The role stays what it is: `iqz_app` owns nothing and is not a
-- superuser, and it is granted on the tables and nothing else. What a
-- connection may do is now the grant rather than the policy, and the
-- grant says the application may read and write the tables.
--
-- Two things the policies were doing are done here instead, because
-- they were the last things holding them up.
--
-- The identity role had `BYPASSRLS` and a grant on every table, because
-- the policies were what narrowed it: it needs to read and provision
-- the user row before the application knows who the user is, and it
-- needs the grants of a client to turn a group into a grant. It is
-- granted on the three identity tables and nothing else, and the
-- attribute goes with the policies. Leaving it on would be a footgun:
-- the next table somebody switches Row Level Security on would be
-- switched off for that role without anybody asking.
--
-- The `app_*` functions were executable by anybody who could open a
-- connection, and two of them delete: `app_purge_audit_log()` and
-- `app_purge_search_analytics()` would empty the audit log and the
-- search analytics for whoever called them. The knex migrations
-- revoked them and the Prisma baseline did not recreate the revoke, so
-- a fresh database had it and the live one did not. It is restored
-- here, and it is restored on every function the application calls, so
-- that a role which is not the application cannot call them at all.
DO $$
DECLARE
  r record;
BEGIN
  -- Every table that had Row Level Security loses it.
  FOR r IN
    SELECT c.relname AS table
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relkind = 'r'
       AND c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', r.table);
  END LOOP;

  -- Every policy goes. They are the rules the application now holds,
  -- and a policy left behind is a rule that reads as if it were still
  -- in force.
  FOR r IN
    SELECT p.polname AS policy, c.relname AS table
      FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.policy, r.table);
  END LOOP;
END
$$;

-- The identity role.
--
-- The roles that carried `BYPASSRLS` are the identity roles: that is
-- what the attribute was for, and it is what the application calls the
-- role that resolves a principal. They are narrowed to the three
-- tables the identity path reads, and the attribute is taken away.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT rolname
      FROM pg_roles
     WHERE (rolbypassrls AND NOT rolsuper)
        OR rolname = 'iqz_identity'
  LOOP
    EXECUTE format('ALTER ROLE %I NOBYPASSRLS', r.rolname);
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r.rolname);
    EXECUTE format(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON public.users, public.user_client_access, public.clients TO %I',
      r.rolname
    );
  END LOOP;
END
$$;

-- The functions.
--
-- Executable by the application role and by nobody else. The two that
-- delete are the ones that matter: they are `SECURITY DEFINER` and they
-- take no argument about who is calling.
REVOKE ALL ON FUNCTION public.app_can_write() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_count_article_impression() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_count_article_view() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_current_share_link_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_current_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_display_names(ids uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_granted_client_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_purge_audit_log(retention_days integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_purge_audit_log_for_subject_prefix(subject_prefix text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_purge_search_analytics(retention_days integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_shared_article_ids() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_slug_is_taken(candidate text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_soft_delete_attachments(target_article uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.app_can_write() TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_count_article_impression() TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_count_article_view() TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_current_share_link_id() TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_current_user_id() TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_display_names(ids uuid[]) TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_granted_client_ids() TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_is_admin() TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_purge_audit_log(retention_days integer) TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_purge_audit_log_for_subject_prefix(subject_prefix text) TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_purge_search_analytics(retention_days integer) TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_shared_article_ids() TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_slug_is_taken(candidate text) TO iqz_app;
GRANT EXECUTE ON FUNCTION public.app_soft_delete_attachments(target_article uuid) TO iqz_app;

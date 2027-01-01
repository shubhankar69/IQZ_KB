-- The audit log is append-only again.
--
-- The trigger that says so exempted the role that owns the schema:
--
--   IF current_user IN ('iqz_admin', 'postgres') THEN RETURN ...; END IF;
--
-- The application runs as `postgres` now, so the exemption was the
-- application, and the log was not append-only against it: a row could
-- be rewritten or removed by the very connection that writes it.
--
-- The exemption is the purge now, and only the purge. The retention
-- sweep removes the rows that have aged out, and it says so by setting a
-- flag in the transaction it runs in. Nothing else sets that flag, and
-- the application has no path that sets it, so the trigger refuses every
-- other change to the log.
--
-- A superuser can still switch the trigger off, as a superuser can
-- always. What this restores is the protection against an accident: a
-- stray `UPDATE` or `DELETE` in the application code is refused by the
-- database, the way it was before the application moved to the
-- superuser.

/**
 * The trigger that holds the log.
 *
 * The flag is read with the two-argument `current_setting`, which gives
 * NULL when the setting was never made, and the NULL is what makes the
 * difference between a sweep and everything else.
 */
CREATE OR REPLACE FUNCTION public.audit_log_is_append_only()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
    BEGIN
      /**
       * The sweep, and only the sweep.
       *
       * The rows are written and never changed. The one exception is
       * the retention sweep, which removes the rows that have aged out,
       * and it says so by setting this flag in the transaction it runs
       * in. The flag evaporates with the transaction.
       */
      IF coalesce(current_setting('app.audit_purge', true), '') = 'on' THEN
        RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
      END IF;

      RAISE EXCEPTION
        'audit_log is append-only: % on it is not permitted', TG_OP
        USING ERRCODE = 'restrict_violation';
    END;
    $function$;

/**
 * The sweep, by age.
 *
 * The flag is set before the deletion, in the same transaction, and the
 * trigger sees it there.
 */
CREATE OR REPLACE FUNCTION public.app_purge_audit_log(retention_days integer)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    DECLARE
      cutoff timestamptz := now() - make_interval(days => retention_days);
      removed bigint := 0;
    BEGIN
      IF retention_days IS NULL OR retention_days < 1 THEN
        RAISE EXCEPTION 'retention_days must be at least one day';
      END IF;

      PERFORM set_config('app.audit_purge', 'on', true);

      DELETE FROM audit_log WHERE created_at < cutoff;

      GET DIAGNOSTICS removed = ROW_COUNT;

      RETURN removed;
    END
    $function$;

/**
 * The sweep, by subject.
 *
 * The same flag, for the same reason.
 */
CREATE OR REPLACE FUNCTION public.app_purge_audit_log_for_subject_prefix(subject_prefix text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    DECLARE
      removed bigint := 0;
    BEGIN
      IF subject_prefix IS NULL OR subject_prefix = '' THEN
        RAISE EXCEPTION 'subject_prefix must not be empty';
      END IF;

      PERFORM set_config('app.audit_purge', 'on', true);

      DELETE FROM audit_log
       WHERE actor_id IN (
         SELECT id FROM users WHERE keycloak_sub LIKE subject_prefix || '%'
       );

      GET DIAGNOSTICS removed = ROW_COUNT;

      RETURN removed;
    END
    $function$;

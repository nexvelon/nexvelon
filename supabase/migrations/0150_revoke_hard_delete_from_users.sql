-- 0150_revoke_hard_delete_from_users.sql
-- PERM-GRANULAR-1 (U1) — close the hard-delete hole.
--
-- hard_delete_client(uuid) and hard_delete_site(uuid) are SECURITY DEFINER and
-- permanently wipe a client/site and everything under it. They check nothing about
-- the caller: the app calls them only through the service-role client, after its
-- own Admin check (app/(app)/clients/actions.ts hardDeleteClientAction /
-- hardDeleteSiteAction). 0069/0070 revoked them from PUBLIC, but `authenticated`
-- still held EXECUTE (re-stated by 0138's grant loop), so any signed-in user —
-- a Subcontractor included — could call rpc('hard_delete_client') directly.
--
-- After this, only service_role may execute them. The app's path is unchanged.
-- Writes no rows; alters no table.

REVOKE EXECUTE ON FUNCTION public.hard_delete_client(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.hard_delete_site(uuid)   FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.hard_delete_client(uuid) TO service_role;
GRANT  EXECUTE ON FUNCTION public.hard_delete_site(uuid)   TO service_role;

DO $$
BEGIN
  IF has_function_privilege('authenticated', 'public.hard_delete_client(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.hard_delete_site(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.hard_delete_client(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.hard_delete_site(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '0150: a signed-in or anonymous user can still execute a hard-delete function';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.hard_delete_client(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.hard_delete_site(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '0150: service_role lost EXECUTE on a hard-delete function';
  END IF;
END $$;

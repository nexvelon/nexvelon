-- PERM-DB-2 addendum (Jay, 2026-12-06) — technicians' personal records.
--
-- tech_absences (incl. SICK and a free-text reason) and tech_certifications (licence /
-- reference numbers, attached files) were readable by every signed-in account. Jay: they
-- must be readable by that tech himself, Admin, the scheduler and the PM — no other techs
-- or roles until he grants it, and grantable to anyone later.
--
--   • techs.profile_id — links a tech to their login (set by Admin in Settings → Techs).
--     Nullable; one login per tech. Readable column (techs SELECT is column-granted, 0152).
--   • scheduling:viewInternal (an existing grid cell, unused until now) = "see technicians'
--     personal records". Granted to every role holding scheduling:edit (the scheduler:
--     today ProjectManager); Admin holds every cell. Grantable per role / per person.
--   • tech_absences / tech_certifications SELECT: Admin, scheduling:viewInternal, or the
--     linked tech himself. Writes stay scheduling:edit (0160).
--   tech_working_hours (weekly hours) is unchanged — not personal records.
--
-- Data: techs 0 rows (ADD COLUMN, nullable — nothing to back-fill).
-- role_permission_matrix 341 → 342 (+1 ProjectManager scheduling:viewInternal),
-- permission_audit 169 → 170 (+1). No other row changes.

ALTER TABLE public.techs ADD COLUMN IF NOT EXISTS profile_id uuid
  REFERENCES public.profiles(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS techs_profile_id_key ON public.techs(profile_id) WHERE profile_id IS NOT NULL;
GRANT SELECT (profile_id) ON public.techs TO authenticated;

CREATE OR REPLACE FUNCTION public.nx_sees_tech_records(p_tech uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.nx_has_perm('scheduling', 'viewInternal')
      OR EXISTS (SELECT 1 FROM public.techs t WHERE t.id = p_tech AND t.profile_id = auth.uid())
$$;
REVOKE EXECUTE ON FUNCTION public.nx_sees_tech_records(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nx_sees_tech_records(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS tech_absences_select_authenticated ON public.tech_absences;
DROP POLICY IF EXISTS tech_absences_select ON public.tech_absences;
CREATE POLICY tech_absences_select ON public.tech_absences FOR SELECT TO authenticated
  USING (public.nx_sees_tech_records(tech_id));

DROP POLICY IF EXISTS tech_certifications_select_authenticated ON public.tech_certifications;
DROP POLICY IF EXISTS tech_certifications_select ON public.tech_certifications;
CREATE POLICY tech_certifications_select ON public.tech_certifications FOR SELECT TO authenticated
  USING (public.nx_sees_tech_records(tech_id));

INSERT INTO public.role_permission_matrix (role, resource, action)
SELECT DISTINCT m.role, 'scheduling', 'viewInternal' FROM public.role_permission_matrix m
WHERE m.resource = 'scheduling' AND m.action = 'edit' AND m.role <> 'Admin'
ON CONFLICT DO NOTHING;
INSERT INTO public.permission_audit (actor_user_id, target_role, resource, action, change_type, old_state, new_state, reason)
SELECT NULL, m.role, 'scheduling', 'viewInternal', 'role_baseline_grant', NULL, 'granted',
  'PERM-DB-2 addendum (migration 0161): Jay — technicians'' absences (incl. sick) and certifications are readable by the tech himself, Admin, the scheduler and the PM only; scheduling:viewInternal = "see technicians'' personal records", given to the scheduler role (scheduling:edit).'
FROM public.role_permission_matrix m
WHERE m.resource = 'scheduling' AND m.action = 'edit' AND m.role <> 'Admin';

DO $chk$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(tablename || '.' || policyname, ', ') INTO v_bad FROM pg_policies
  WHERE schemaname = 'public' AND tablename IN ('tech_absences', 'tech_certifications')
    AND cmd IN ('SELECT', 'ALL') AND coalesce(qual, '') ~* '^\(?\s*true\s*\)?$';
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION '0161: open read rule left: %', v_bad; END IF;
  IF NOT has_column_privilege('authenticated', 'public.techs', 'profile_id', 'SELECT') THEN
    RAISE EXCEPTION '0161: techs.profile_id not readable';
  END IF;
END $chk$;

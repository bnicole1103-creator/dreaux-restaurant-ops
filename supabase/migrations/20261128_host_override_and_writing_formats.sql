BEGIN;

CREATE OR REPLACE FUNCTION public.reservation_can_override_capacity(p_location_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL
  AND public.closeout_is_member(p_location_id) IS TRUE
  AND public.app_access_allowed(p_location_id,'floor','reservations') IS TRUE
  AND (
   public.mod_is_manager(p_location_id) IS TRUE
   OR EXISTS (
    SELECT 1 FROM public.location_memberships m
    WHERE m.location_id=p_location_id AND m.user_id=auth.uid()
     AND m.status='active' AND m.role='host'
   )
  );
$$;
REVOKE ALL ON FUNCTION public.reservation_can_override_capacity(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_can_override_capacity(uuid) TO authenticated;

DO $$
DECLARE
 definition text := pg_get_functiondef('public.reservation_overbook_save(uuid,uuid,jsonb,text,text,text)'::regprocedure);
 manager_guard text := $pattern$public[.]mod_is_manager[(][[:space:]]*p_location_id[[:space:]]*[)][[:space:]]+IS[[:space:]]+NOT[[:space:]]+TRUE$pattern$;
 matches integer;
BEGIN
 SELECT count(*) INTO matches FROM regexp_matches(definition,manager_guard,'gi');
 IF matches=1 THEN
  EXECUTE replace(
   regexp_replace(definition,manager_guard,'public.reservation_can_override_capacity(p_location_id) IS NOT TRUE','i'),
   'Management reservation access required.',
   'Host or management reservation access required.'
  );
 ELSIF matches<>0 OR position('public.reservation_can_override_capacity(p_location_id)' IN definition)=0 THEN
  RAISE EXCEPTION 'Unexpected reservation override function. No changes applied.';
 END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.preshift_writing_formats (
 location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 80),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 12000),
 PRIMARY KEY(location_id,user_id,name)
);
ALTER TABLE public.preshift_writing_formats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.preshift_writing_formats FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.preshift_writing_formats TO authenticated;
DROP POLICY IF EXISTS own_preshift_writing_formats ON public.preshift_writing_formats;
CREATE POLICY own_preshift_writing_formats ON public.preshift_writing_formats
FOR ALL TO authenticated
USING (user_id=auth.uid() AND public.app_access_allowed(location_id,'posts','builder') IS TRUE)
WITH CHECK (user_id=auth.uid() AND public.app_access_allowed(location_id,'posts','builder') IS TRUE);

NOTIFY pgrst,'reload schema';
COMMIT;

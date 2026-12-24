BEGIN;
CREATE TABLE IF NOT EXISTS reservation_agent_private.background_settings(
 location_id uuid PRIMARY KEY REFERENCES public.locations(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false,
 authorizer uuid NOT NULL,
 enabled_at timestamptz NOT NULL DEFAULT now(),
 guest_cursor text NOT NULL,
 guest_after text NOT NULL DEFAULT '',
 lease_token uuid,
 lease_until timestamptz,
 last_run_at timestamptz,
 last_error text,
 last_reviewed int NOT NULL DEFAULT 0,
 last_booked int NOT NULL DEFAULT 0
);
ALTER TABLE reservation_agent_private.background_settings ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS reservation_agent_private.background_runtime(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),last_ping_at timestamptz,feed_ok boolean,feed_checked_at timestamptz);
ALTER TABLE reservation_agent_private.background_runtime ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON reservation_agent_private.background_runtime FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON reservation_agent_private.background_settings FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE reservation_agent_private.activity ADD COLUMN IF NOT EXISTS performed_by text NOT NULL DEFAULT 'staff_session';
-- Authorization is a setting made by a real manager, never a stored browser token.
CREATE OR REPLACE FUNCTION reservation_agent_private.authorizer_valid(l uuid,u uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.location_memberships m JOIN public.locations x ON x.id=m.location_id
 JOIN public.organization_memberships o ON o.organization_id=x.organization_id AND o.user_id=m.user_id AND o.status='active'
 LEFT JOIN public.closeout_permissions p ON p.location_id=m.location_id AND p.user_id=m.user_id
 WHERE m.location_id=l AND m.user_id=u AND m.status='active' AND coalesce(p.access_level,
 CASE WHEN m.role IN ('owner','general_manager') THEN m.role WHEN m.role IN ('manager','assistant_manager') THEN 'manager' ELSE 'staff' END)
 IN ('owner','general_manager','manager'));
$$;
REVOKE ALL ON FUNCTION reservation_agent_private.authorizer_valid(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION reservation_agent_private.require_worker()
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Background service required.' USING errcode='42501'; END IF; END;$$;
REVOKE ALL ON FUNCTION reservation_agent_private.require_worker() FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION reservation_agent_private.require_lease(l uuid,t uuid)
RETURNS reservation_agent_private.background_settings LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s reservation_agent_private.background_settings%rowtype;
BEGIN
 PERFORM reservation_agent_private.require_worker();
 SELECT * INTO s FROM reservation_agent_private.background_settings WHERE location_id=l AND enabled AND lease_token=t AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND OR NOT reservation_agent_private.authorizer_valid(l,s.authorizer) THEN RAISE EXCEPTION 'Background agent paused or lease expired.' USING errcode='42501'; END IF;
 RETURN s;
END;$$;
REVOKE ALL ON FUNCTION reservation_agent_private.require_lease(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.reservation_agent_background_settings(p_location uuid,p_enabled boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s reservation_agent_private.background_settings%rowtype;
BEGIN
 PERFORM public.reservation_confirmation_access(p_location);
 IF p_enabled IS NOT NULL THEN
  INSERT INTO reservation_agent_private.background_settings(location_id,enabled,authorizer,enabled_at,guest_cursor)
  VALUES(p_location,p_enabled,auth.uid(),clock_timestamp(),to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  ON CONFLICT(location_id) DO UPDATE SET enabled=excluded.enabled,authorizer=excluded.authorizer,
  enabled_at=CASE WHEN excluded.enabled AND NOT reservation_agent_private.background_settings.enabled THEN excluded.enabled_at ELSE reservation_agent_private.background_settings.enabled_at END,
  guest_cursor=CASE WHEN excluded.enabled AND NOT reservation_agent_private.background_settings.enabled THEN excluded.guest_cursor ELSE reservation_agent_private.background_settings.guest_cursor END,
  guest_after=CASE WHEN excluded.enabled AND NOT reservation_agent_private.background_settings.enabled THEN '' ELSE reservation_agent_private.background_settings.guest_after END,
  lease_token=NULL,lease_until=NULL,last_error=NULL;
 END IF;
 SELECT * INTO s FROM reservation_agent_private.background_settings WHERE location_id=p_location;
 RETURN jsonb_build_object('enabled',coalesce(s.enabled,false),'enabled_at',s.enabled_at,'last_run_at',s.last_run_at,'last_error',s.last_error,
 'last_reviewed',coalesce(s.last_reviewed,0),'last_booked',coalesce(s.last_booked,0),'running',coalesce(s.lease_until>clock_timestamp(),false),'scheduler',(SELECT to_jsonb(r)-'singleton' FROM reservation_agent_private.background_runtime r WHERE singleton));
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_settings(uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_settings(uuid,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.reservation_agent_background_claim()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s reservation_agent_private.background_settings%rowtype;
BEGIN
 PERFORM reservation_agent_private.require_worker();
 SELECT * INTO s FROM reservation_agent_private.background_settings x WHERE x.enabled AND coalesce(x.lease_until,'-infinity')<=clock_timestamp()
 AND reservation_agent_private.authorizer_valid(x.location_id,x.authorizer) ORDER BY x.last_run_at NULLS FIRST LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE reservation_agent_private.background_settings SET lease_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '90 seconds' WHERE location_id=s.location_id RETURNING * INTO s;
 RETURN jsonb_build_object('location',s.location_id,'lease',s.lease_token,'guest_cursor',s.guest_cursor,'guest_after',s.guest_after,
 'guest_feed',EXISTS(SELECT 1 FROM public.operations_inquiry_sync WHERE location_id=s.location_id) AND (SELECT count(*) FROM public.operations_inquiry_sync)=1);
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_claim() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_claim() TO service_role;

CREATE OR REPLACE FUNCTION public.reservation_agent_background_hosts(p_location uuid,p_lease uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s reservation_agent_private.background_settings%rowtype;
BEGIN
 s:=reservation_agent_private.require_lease(p_location,p_lease);
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.created_at,h.id),'[]'::jsonb) FROM
 (SELECT * FROM public.reservation_inquiries x WHERE x.location_id=p_location AND x.created_at>=s.enabled_at
 AND lower(replace(x.status,' ','_')) IN ('new','ready_for_review')
 AND NOT EXISTS(SELECT 1 FROM public.inquiry_archives a WHERE a.location_id=x.location_id AND a.source='Host' AND a.inquiry_id=x.id::text)
 AND NOT EXISTS(SELECT 1 FROM inquiry_booking_private.links a WHERE a.location_id=x.location_id AND a.source='Host' AND a.inquiry_id=x.id::text)
 AND NOT EXISTS(SELECT 1 FROM reservation_agent_private.activity a WHERE a.location_id=x.location_id AND a.source='Host' AND a.inquiry_id=x.id::text)
 ORDER BY x.created_at,x.id LIMIT 8) h);
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_hosts(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_hosts(uuid,uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.reservation_agent_background_seen(p_location uuid,p_lease uuid,p_source text,p_inquiry text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM reservation_agent_private.require_lease(p_location,p_lease);
 RETURN EXISTS(SELECT 1 FROM public.inquiry_archives WHERE location_id=p_location AND source=p_source AND inquiry_id=p_inquiry)
 OR EXISTS(SELECT 1 FROM inquiry_booking_private.links WHERE location_id=p_location AND source=p_source AND inquiry_id=p_inquiry)
 OR EXISTS(SELECT 1 FROM reservation_agent_private.activity WHERE location_id=p_location AND source=p_source AND inquiry_id=p_inquiry);
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_seen(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_seen(uuid,uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.reservation_agent_background_exception(p_location uuid,p_lease uuid,p_source text,p_inquiry text,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s reservation_agent_private.background_settings%rowtype;
BEGIN
 s:=reservation_agent_private.require_lease(p_location,p_lease);
 IF p_source NOT IN ('Host','Guest form') OR coalesce(length(p_inquiry),0) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Invalid inquiry'; END IF;
 IF EXISTS(SELECT 1 FROM inquiry_booking_private.links WHERE location_id=p_location AND source=p_source AND inquiry_id=p_inquiry)
 OR EXISTS(SELECT 1 FROM public.inquiry_archives WHERE location_id=p_location AND source=p_source AND inquiry_id=p_inquiry) THEN RETURN; END IF;
 INSERT INTO reservation_agent_private.activity(location_id,source,inquiry_id,outcome,reason,actor,performed_by)
 VALUES(p_location,p_source,p_inquiry,'Needs staff',left(coalesce(nullif(btrim(p_reason),''),'Manual review required.'),500),s.authorizer,'background_agent')
 ON CONFLICT(location_id,source,inquiry_id) DO NOTHING;
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_exception(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_exception(uuid,uuid,text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.reservation_agent_background_advance(p_location uuid,p_lease uuid,p_received text,p_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s reservation_agent_private.background_settings%rowtype;
BEGIN
 s:=reservation_agent_private.require_lease(p_location,p_lease);
 IF p_received !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$' OR coalesce(length(p_id),0) NOT BETWEEN 1 AND 100
 OR (p_received,p_id)<=(s.guest_cursor,s.guest_after) THEN RAISE EXCEPTION 'Invalid inquiry cursor.'; END IF;
 UPDATE reservation_agent_private.background_settings SET guest_cursor=p_received,guest_after=p_id WHERE location_id=p_location;
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_advance(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_advance(uuid,uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.reservation_agent_background_finish(p_location uuid,p_lease uuid,p_reviewed int,p_booked int,p_error text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM reservation_agent_private.require_worker();
 UPDATE reservation_agent_private.background_settings SET lease_token=NULL,lease_until=NULL,last_run_at=clock_timestamp(),
 last_reviewed=greatest(0,least(16,coalesce(p_reviewed,0))),last_booked=greatest(0,least(16,coalesce(p_booked,0))),last_error=left(p_error,300)
 WHERE location_id=p_location AND enabled AND lease_token=p_lease;
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_finish(uuid,uuid,int,int,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_finish(uuid,uuid,int,int,text) TO service_role;

-- Private copies of the verified production capacity snapshot and guest capture;
-- no user identity is fabricated. Only the lease-gated RPC below may invoke them.
CREATE OR REPLACE FUNCTION reservation_agent_private.background_capacity_base(p_location_id uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 cfg jsonb;
 payload jsonb;
 tables_json jsonb;
 bookings_json jsonb;
 opens timestamptz;
 closes timestamptz;
 ready boolean;
 org uuid;
BEGIN
 IF p_day IS NULL THEN
  RAISE EXCEPTION 'Choose a day.';
 END IF;

 SELECT organization_id INTO org
 FROM public.locations WHERE id=p_location_id;

 -- weekly-capacity-v1
 SELECT capacity_private.effective_config(p_location_id,p_day) INTO cfg;
 ready:=cfg IS NOT NULL;

 cfg:=coalesce(
  cfg,
  '{"duration":90,"buffer":15,"step":15,"open":"12:00","close":"22:00","closed":false,"joinGroups":[],"blockedTables":[]}'::jsonb
 );

 opens:=(p_day+(cfg->>'open')::time)
  AT TIME ZONE 'America/Chicago';

 closes:=(
  (
   p_day+CASE
    WHEN (cfg->>'close')::time<=(cfg->>'open')::time
    THEN 1 ELSE 0
   END
  )+(cfg->>'close')::time
 ) AT TIME ZONE 'America/Chicago';

 SELECT coalesce(
  jsonb_agg(
   jsonb_build_object(
    'id',t.id,
    'name',t.table_name,
    'seats',t.seat_count,
    'room',t.room_id,
    'roomName',r.name
   ) ORDER BY t.id
  ),
  '[]'
 )
 INTO tables_json
 FROM public.floor_tables t
 JOIN public.rooms r
  ON r.id=t.room_id AND r.location_id=p_location_id
 WHERE t.location_id=p_location_id
  AND r.is_active
  AND coalesce((to_jsonb(t)->>'is_active')::boolean,true);

 WITH live AS (
  SELECT s.*,to_jsonb(s) j
  FROM public.table_sessions s
  JOIN public.shifts sh ON sh.id=s.shift_id
  WHERE sh.location_id=p_location_id
   AND s.closed_at IS NULL
   AND p_day=(now() AT TIME ZONE 'America/Chicago')::date
 ),
 booked AS (
  SELECT
   r.id::text id,
   r.guest_name name,
   r.party_size party,
   extract(
    epoch FROM (
     (r.reservation_date+r.reservation_time::time)
     AT TIME ZONE 'America/Chicago'
    )
   )/60 start,
   extract(
    epoch FROM (
     (r.reservation_date+r.reservation_time::time)
     AT TIME ZONE 'America/Chicago'
    )
   )/60+coalesce(l.minutes,(capacity_private.effective_config(r.location_id,r.reservation_date)->>'duration')::integer,(cfg->>'duration')::integer) ending,
   CASE
    WHEN coalesce(
     jsonb_array_length(to_jsonb(r)->'table_ids'),0
    )>0 THEN to_jsonb(r)->'table_ids'
    WHEN r.table_id IS NULL THEN '[]'::jsonb
    ELSE jsonb_build_array(r.table_id)
   END ids,
   coalesce(to_jsonb(r)->>'dining_area','') room,
   r.edit_version version,
   false is_live
  FROM public.reservations r
  LEFT JOIN capacity_private.lengths l
   ON l.reservation_id=r.id
  LEFT JOIN capacity_private.days d
   ON d.location_id=r.location_id
   AND d.day=r.reservation_date
  WHERE r.location_id=p_location_id
   AND r.reservation_date BETWEEN p_day-1 AND p_day+1
   AND lower(coalesce(r.status,'')) NOT IN (
    'cancelled','canceled','removed','completed',
    'departed','no_show','no show'
   )
   AND to_jsonb(r)->>'deleted_at' IS NULL
   AND NOT EXISTS(
    SELECT 1 FROM live s
    WHERE s.j->>'reservation_id'=r.id::text
   )
 ),
 occupied AS (
  SELECT
   'live:'||s.id::text id,
   coalesce(s.guest_name,'Seated party') name,
   s.party_size party,
   extract(epoch FROM s.seated_at)/60 start,
   greatest(
    extract(epoch FROM closes)/60,
    extract(epoch FROM s.seated_at)/60
     +(cfg->>'duration')::integer
   ) ending,
   coalesce(
    (
     SELECT jsonb_agg(DISTINCT table_id ORDER BY table_id)
     FROM public.table_session_tables
     WHERE table_session_id=s.id
    ),
    jsonb_build_array(s.table_id)
   ) ids,
   '' room,
   0 version,
   true is_live
  FROM live s
 ),
 all_rows AS (
  SELECT * FROM booked
  UNION ALL
  SELECT * FROM occupied
 )
 SELECT coalesce(
  jsonb_agg(
   jsonb_build_object(
    'id',id,'name',name,'party',party,
    'start',start,'end',ending,
    'tableIds',ids,'room',room,
    'version',version,'live',is_live
   ) ORDER BY id
  ),
  '[]'
 )
 INTO bookings_json
 FROM all_rows
 WHERE start IS NULL
 OR (
  start<extract(epoch FROM closes)/60
  AND ending+(cfg->>'buffer')::integer
   >extract(epoch FROM opens)/60
 );

 payload:=jsonb_build_object(
  'day',p_day,
  'configured',ready,
    'settings_key',capacity_private.settings_key(p_location_id,p_day),
    'date_override',EXISTS(SELECT 1 FROM capacity_private.days WHERE location_id=p_location_id AND day=p_day),
    'weekly_config',(SELECT config FROM capacity_private.weekdays WHERE location_id=p_location_id AND weekday=extract(dow FROM p_day)::integer),
    
  'config',cfg,
  'tables',tables_json,
  'bookings',bookings_json,
  'organization',org,
  'open',extract(epoch FROM opens)/60,
  'close',extract(epoch FROM closes)/60
 );

 RETURN payload||jsonb_build_object(
  'fingerprint',md5(payload::text),
  'now',extract(epoch FROM now())/60,
  'canManage',public.mod_is_manager(p_location_id) IS TRUE,
  'slots',coalesce(
   (
    SELECT jsonb_agg(
     jsonb_build_object(
      'value',extract(epoch FROM t)/60,
      'label',to_char(
       t AT TIME ZONE 'America/Chicago',
       'FMHH12:MI AM'
      )
     ) ORDER BY t
    )
    FROM generate_series(
     opens,
     closes,
     make_interval(mins=>(cfg->>'step')::integer)
    ) t
   ),
   '[]'::jsonb
  )
 );
END $function$;

CREATE OR REPLACE FUNCTION reservation_agent_private.background_sources(p_location_id uuid, p_keys text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 result jsonb;
 links jsonb:='{}';
begin
 if coalesce(cardinality(p_keys),0)>250 then
  raise exception 'Too many reservation keys.';
 end if;

 if to_regclass('inquiry_booking_private.links') is not null then
  execute
   'select coalesce(
     jsonb_object_agg(reservation_id::text,source),
     ''{}''::jsonb
    )
    from inquiry_booking_private.links
    where location_id=$1
    and reservation_id::text=any($2)'
  into links using p_location_id,p_keys;
 end if;

 select coalesce(
  jsonb_object_agg(
   r.id::text,
   coalesce(
    links->>r.id::text,
    nullif(to_jsonb(r)->>'imported_source',''),
    nullif(to_jsonb(r)->>'source',''),
    'Not recorded'
   )
  ),
  '{}'
 )
 into result
 from public.reservations r
 where r.location_id=p_location_id
 and r.id::text=any(p_keys);

 return result;
end
$function$;

CREATE OR REPLACE FUNCTION reservation_agent_private.background_capacity(p_location_id uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d jsonb;b jsonb;sources jsonb;begin
 d:=reservation_agent_private.background_capacity_base(p_location_id,p_day);
 b:=capacity_private.block_rows(p_location_id,to_timestamp((d->>'open')::numeric*60),to_timestamp((d->>'close')::numeric*60));
 sources:=reservation_agent_private.background_sources(p_location_id,array(select x->>'id' from jsonb_array_elements(d->'bookings') x where not coalesce((x->>'live')::boolean,false)));
 d:=d||jsonb_build_object('blocks',b,'bookings',(select coalesce(jsonb_agg(x||jsonb_build_object('locked',coalesce((select r.placement_locked from public.reservations r where r.location_id=p_location_id and r.id::text=x->>'id'),false),'source',case when coalesce((x->>'live')::boolean,false) then coalesce((select h.source from public.floor_seating_history_v1 h where 'live:'||h.session_id::text=x->>'id'),'Seated party') else sources->>(x->>'id') end)),'[]') from jsonb_array_elements(d->'bookings') x),'sections',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'tableIds',p.table_ids)),'[]') from public.floor_section_plans p where p.location_id=p_location_id and p.cancelled_at is null and p.starts_at<to_timestamp((d->>'close')::numeric*60) and to_timestamp((d->>'open')::numeric*60)<p.ends_at));
 return d||jsonb_build_object('fingerprint',md5((d-'now'-'slots'-'canManage')::text));
end$function$;

CREATE OR REPLACE FUNCTION reservation_agent_private.background_guest_capture(p_location_id uuid, p_organization_id uuid, p_values jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
  v_name text;
  v_normalized text;
  v_phone text;
  v_phone_key text;
  v_email text;
  v_email_key text;
  v_day date;
BEGIN
  v_name := left(
    btrim(coalesce(p_values->>'guest_name', '')),
    200
  );

  IF v_name = '' THEN
    RAISE EXCEPTION 'Guest name is required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.locations l
    WHERE l.id = p_location_id
      AND l.organization_id = p_organization_id
  ) THEN
    RAISE EXCEPTION 'Guest location does not match.';
  END IF;

  v_normalized := public.reservation_normalize(v_name);

  v_phone := nullif(
    left(
      btrim(coalesce(p_values->>'phone', '')),
      100
    ),
    ''
  );

  v_phone_key := nullif(
    right(
      regexp_replace(
        coalesce(v_phone, ''),
        '\D',
        '',
        'g'
      ),
      10
    ),
    ''
  );

  v_email := nullif(
    left(
      lower(btrim(coalesce(p_values->>'email', ''))),
      320
    ),
    ''
  );

  v_email_key := v_email;
  v_day := nullif(p_values->>'reservation_date', '')::date;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(
      'reservation-guest:' || p_location_id::text,
      0
    )
  );

  SELECT g.id
  INTO v_id
  FROM public.reservation_guests g
  WHERE g.location_id = p_location_id
    AND (
      (
        v_email_key IS NOT NULL
        AND g.email_key = v_email_key
      )
      OR (
        v_phone_key IS NOT NULL
        AND g.phone_key = v_phone_key
      )
      OR (
        g.normalized_name = v_normalized
        AND (
          (
            v_email_key IS NULL
            AND v_phone_key IS NULL
          )
          OR (
            g.email_key IS NULL
            AND g.phone_key IS NULL
          )
        )
      )
    )
  ORDER BY
    (g.email_key = v_email_key) DESC NULLS LAST,
    (g.phone_key = v_phone_key) DESC NULLS LAST,
    g.updated_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_id IS NULL THEN
    INSERT INTO public.reservation_guests (
      organization_id,
      location_id,
      display_name,
      normalized_name,
      phone,
      phone_key,
      email,
      email_key,
      is_vip,
      is_birthday,
      first_reservation_date,
      last_reservation_date,
      last_occasion,
      last_notes,
      source_details
    )
    VALUES (
      p_organization_id,
      p_location_id,
      v_name,
      v_normalized,
      v_phone,
      v_phone_key,
      v_email,
      v_email_key,
      coalesce((p_values->>'is_vip')::boolean, false),
      coalesce((p_values->>'is_birthday')::boolean, false),
      v_day,
      v_day,
      nullif(p_values->>'occasion', ''),
      nullif(p_values->>'notes', ''),
      CASE
        WHEN jsonb_typeof(p_values->'guest_data') = 'object'
          THEN p_values->'guest_data'
        ELSE '{}'::jsonb
      END
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.reservation_guests
    SET
      display_name = CASE
        WHEN length(v_name) > 0 THEN v_name
        ELSE display_name
      END,
      normalized_name = v_normalized,
      phone = coalesce(v_phone, phone),
      phone_key = coalesce(v_phone_key, phone_key),
      email = coalesce(v_email, email),
      email_key = coalesce(v_email_key, email_key),
      is_vip = is_vip
        OR coalesce((p_values->>'is_vip')::boolean, false),
      is_birthday = is_birthday
        OR coalesce((p_values->>'is_birthday')::boolean, false),
      first_reservation_date = CASE
        WHEN v_day IS NULL THEN first_reservation_date
        ELSE least(
          coalesce(first_reservation_date, v_day),
          v_day
        )
      END,
      last_reservation_date = CASE
        WHEN v_day IS NULL THEN last_reservation_date
        ELSE greatest(
          coalesce(last_reservation_date, v_day),
          v_day
        )
      END,
      last_occasion = coalesce(
        nullif(p_values->>'occasion', ''),
        last_occasion
      ),
      last_notes = coalesce(
        nullif(p_values->>'notes', ''),
        last_notes
      ),
      source_details = source_details ||
        CASE
          WHEN jsonb_typeof(p_values->'guest_data') = 'object'
            THEN p_values->'guest_data'
          ELSE '{}'::jsonb
        END,
      updated_at = clock_timestamp()
    WHERE id = v_id;
  END IF;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION reservation_agent_private.background_capacity_base(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION reservation_agent_private.background_sources(uuid,text[]) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION reservation_agent_private.background_capacity(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION reservation_agent_private.background_guest_capture(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.reservation_agent_background_capacity(p_location uuid,p_lease uuid,p_day date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM reservation_agent_private.require_lease(p_location,p_lease);
 IF p_day IS NULL OR p_day<(now() AT TIME ZONE 'America/Chicago')::date THEN RAISE EXCEPTION 'Choose future date.'; END IF;
 RETURN reservation_agent_private.background_capacity(p_location,p_day);
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_capacity(uuid,uuid,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_capacity(uuid,uuid,date) TO service_role;

-- The background booking path is intentionally restricted to a NEW reservation and arrival-only
-- assignments, with the same table locks, fingerprint, duration, block and overlap validation.
CREATE OR REPLACE FUNCTION public.reservation_agent_background_book(p_location uuid,p_lease uuid,p_source text,p_inquiry text,p_values jsonb,p_fingerprint text,p_tables jsonb,p_duration int,p_host_version timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s reservation_agent_private.background_settings%rowtype; h public.reservation_inquiries%rowtype; d date;t time;party int;n text;ph text;em text;cap jsonb;starts numeric;reset int;
 room uuid;room_name text;org uuid;ids uuid[];gid uuid;rid uuid;ext text;
BEGIN
 s:=reservation_agent_private.require_lease(p_location,p_lease);
 IF p_source NOT IN ('Host','Guest form') OR coalesce(length(p_inquiry),0) NOT BETWEEN 1 AND 200
 OR jsonb_typeof(p_values) IS DISTINCT FROM 'object' OR pg_column_size(p_values)>20000
 OR jsonb_typeof(p_tables) IS DISTINCT FROM 'array' OR jsonb_array_length(p_tables) NOT BETWEEN 1 AND 20
 OR p_duration IS NULL OR p_duration NOT BETWEEN 15 AND 480 THEN RAISE EXCEPTION 'Invalid agent booking.'; END IF;
 d:=(p_values->>'reservation_date')::date;t:=(p_values->>'reservation_time')::time;party:=(p_values->>'party_size')::int;
 n:=btrim(p_values->>'guest_name');ph:=btrim(p_values->>'phone');em:=lower(btrim(coalesce(p_values->>'email','')));room:=(p_values->>'room_id')::uuid;ext:='inquiry:'||p_source||':'||p_inquiry;
 IF party IS NULL OR party NOT BETWEEN 1 AND 15 OR d IS NULL OR d<(now() AT TIME ZONE 'America/Chicago')::date OR t IS NULL
 OR coalesce(length(n),0) NOT BETWEEN 1 AND 200 OR coalesce(length(ph),0) NOT BETWEEN 7 AND 100 OR length(regexp_replace(ph,'[^0-9]','','g'))<7
 OR length(em)>320 OR length(coalesce(p_values->>'notes',''))>4700 OR coalesce(p_values->>'notes','') NOT LIKE 'Reservation agent · automated capacity review%' THEN RAISE EXCEPTION 'Incomplete or ineligible request.'; END IF;
 PERFORM set_config('lock_timeout','4s',true);
 LOCK TABLE public.reservations,public.table_sessions,public.table_session_tables,public.floor_tables,public.rooms,capacity_private.days,capacity_private.blocks,capacity_private.weekdays,public.inquiry_archives IN SHARE ROW EXCLUSIVE MODE;
 PERFORM pg_advisory_xact_lock(hashtextextended('inquiry-booking:'||p_location::text||':'||p_source||':'||p_inquiry,0));
 IF EXISTS(SELECT 1 FROM inquiry_booking_private.links WHERE location_id=p_location AND source=p_source AND inquiry_id=p_inquiry)
 OR EXISTS(SELECT 1 FROM public.inquiry_archives WHERE location_id=p_location AND source=p_source AND inquiry_id=p_inquiry)
 OR EXISTS(SELECT 1 FROM reservation_agent_private.activity WHERE location_id=p_location AND source=p_source AND inquiry_id=p_inquiry) THEN RAISE EXCEPTION 'Inquiry already handled.'; END IF;
 IF p_source='Host' THEN
  SELECT * INTO h FROM public.reservation_inquiries WHERE location_id=p_location AND id::text=p_inquiry FOR UPDATE;
  IF NOT FOUND OR h.created_at<s.enabled_at OR h.updated_at IS DISTINCT FROM p_host_version OR h.inquiry_type<>'table_seating'
  OR lower(replace(h.status,' ','_')) NOT IN ('new','ready_for_review') OR h.party_size IS DISTINCT FROM party OR h.preferred_date IS DISTINCT FROM d
  OR h.preferred_time IS DISTINCT FROM t OR btrim(h.guest_name) IS DISTINCT FROM n OR btrim(h.phone) IS DISTINCT FROM ph
  OR lower(btrim(coalesce(h.email,''))) IS DISTINCT FROM em THEN RAISE EXCEPTION 'Host inquiry changed.'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM public.reservations r WHERE r.location_id=p_location AND
  (r.external_reservation_id=ext OR (r.reservation_date=d AND (right(regexp_replace(coalesce(r.phone,''),'[^0-9]','','g'),10)=right(regexp_replace(ph,'[^0-9]','','g'),10)
  OR (em<>'' AND lower(btrim(r.email))=em) OR (r.reservation_time=t AND public.reservation_normalize(r.guest_name)=public.reservation_normalize(n)))))) THEN RAISE EXCEPTION 'Possible duplicate reservation.'; END IF;
 SELECT name INTO room_name FROM public.rooms WHERE location_id=p_location AND id=room AND is_active;
 IF room_name IS NULL THEN RAISE EXCEPTION 'Seating area changed.'; END IF;
 cap:=reservation_agent_private.background_capacity(p_location,d);
 IF cap->>'fingerprint' IS DISTINCT FROM p_fingerprint OR coalesce((cap->>'configured')::boolean,false) IS NOT TRUE
 OR coalesce((cap->'config'->>'closed')::boolean,false) OR p_duration IS DISTINCT FROM (cap->'config'->>'duration')::int THEN RAISE EXCEPTION 'Availability changed.'; END IF;
 reset:=(cap->'config'->>'buffer')::int;org:=(cap->>'organization')::uuid;
 SELECT (x->>'value')::numeric INTO starts FROM jsonb_array_elements(cap->'slots') x WHERE to_char(to_timestamp((x->>'value')::numeric*60) AT TIME ZONE 'America/Chicago','HH24:MI')=to_char(t,'HH24:MI') LIMIT 1;
 IF starts IS NULL OR starts<(cap->>'now')::numeric OR starts+p_duration+reset>(cap->>'close')::numeric THEN RAISE EXCEPTION 'Arrival outside service window.'; END IF;
 SELECT array_agg(value::uuid) INTO ids FROM jsonb_array_elements_text(p_tables);
 IF cardinality(ids)<>(SELECT count(DISTINCT x) FROM unnest(ids) x) THEN RAISE EXCEPTION 'Invalid table plan.'; END IF;
 IF cardinality(ids)>1 AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(cap->'config'->'joinGroups') g
 WHERE (SELECT array_agg(value ORDER BY value) FROM jsonb_array_elements_text(g.value))=(SELECT array_agg(value ORDER BY value) FROM jsonb_array_elements_text(p_tables))) THEN RAISE EXCEPTION 'Use an approved joined table group.'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_tables) i WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(cap->'tables') z
 WHERE z->>'id'=i.value AND z->>'room'=room::text AND NOT(cap->'config'->'blockedTables' ? i.value)))
 OR coalesce((SELECT sum((z->>'seats')::int) FROM jsonb_array_elements(cap->'tables') z WHERE p_tables ? (z->>'id')),0)<party THEN RAISE EXCEPTION 'Table capacity or room changed.'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(capacity_private.block_rows(p_location,to_timestamp(starts*60),to_timestamp((starts+p_duration+reset)*60))) b
 WHERE b->>'scope'='day' OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_tables) i WHERE b->'tableIds' ? i.value)) THEN RAISE EXCEPTION 'Arrival blocked.'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(cap->'bookings') b WHERE b->>'start' IS NULL OR b->>'end' IS NULL OR
 (starts<(b->>'end')::numeric+reset AND (b->>'start')::numeric<starts+p_duration+reset AND
 (jsonb_array_length(coalesce(b->'tableIds','[]'::jsonb))=0 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_tables) i WHERE b->'tableIds' ? i.value)))) THEN RAISE EXCEPTION 'Overlapping party requires staff review.'; END IF;
 gid:=reservation_agent_private.background_guest_capture(p_location,org,p_values);
 INSERT INTO public.reservations(organization_id,location_id,reservation_date,reservation_time,guest_name,party_size,phone,email,dining_area,notes,status,imported_source,external_reservation_id,guestbook_guest_id,table_id,table_ids)
 VALUES(org,p_location,d,t,n,party,ph,nullif(em,''),room_name,concat_ws(E'\n',p_values->>'notes','Background reservation agent · manager-authorized','Inquiry reference: '||p_source||' / '||p_inquiry),'booked','manual',ext,gid,ids[1],ids) RETURNING id INTO rid;
 INSERT INTO inquiry_booking_private.links(location_id,source,inquiry_id,reservation_id,created_by,source_snapshot) VALUES(p_location,p_source,p_inquiry,rid,s.authorizer,p_values||jsonb_build_object('performed_by','background_agent'));
 INSERT INTO capacity_private.lengths(reservation_id,minutes) VALUES(rid,p_duration);
 INSERT INTO capacity_private.audit(location_id,day,actor,action,details) VALUES(p_location,d,s.authorizer,'arrival_table_assignment',jsonb_build_object('reservation_id',rid,'table_ids',ids,'performed_by','background_agent'));
 INSERT INTO reservation_agent_private.activity(location_id,source,inquiry_id,outcome,reason,reservation_id,actor,performed_by)
 VALUES(p_location,p_source,p_inquiry,'Booked · needs link','Background booking verified. Guest confirmation/card is pending; staff must send the link until automatic messaging is verified.',rid,s.authorizer,'background_agent');
 RETURN jsonb_build_object('reservation_id',rid,'capacity_verified',true,'message_sent',false);
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_book(uuid,uuid,text,text,jsonb,text,jsonb,int,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_book(uuid,uuid,text,text,jsonb,text,jsonb,int,timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.reservation_agent_background_ping(p_feed_ok boolean DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM reservation_agent_private.require_worker();
 INSERT INTO reservation_agent_private.background_runtime(singleton,last_ping_at,feed_ok,feed_checked_at)
 VALUES(true,clock_timestamp(),p_feed_ok,CASE WHEN p_feed_ok IS NULL THEN NULL ELSE clock_timestamp() END)
 ON CONFLICT(singleton) DO UPDATE SET last_ping_at=excluded.last_ping_at,feed_ok=coalesce(excluded.feed_ok,reservation_agent_private.background_runtime.feed_ok),
 feed_checked_at=coalesce(excluded.feed_checked_at,reservation_agent_private.background_runtime.feed_checked_at);
END;$$;
REVOKE ALL ON FUNCTION public.reservation_agent_background_ping(boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reservation_agent_background_ping(boolean) TO service_role;

-- Independent minute scheduler; reuses the existing protected dispatch credential without exposing it.
CREATE OR REPLACE FUNCTION reservation_agent_private.background_tick()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tok text;
BEGIN
 SELECT decrypted_secret INTO tok FROM vault.decrypted_secrets WHERE name='justinis_push_dispatch';
 IF tok IS NULL THEN RETURN; END IF;
 PERFORM net.http_post(url:='https://ipgkhvnedtkfqtfflgow.supabase.co/functions/v1/reservation-agent-background',
 headers:=jsonb_build_object('Content-Type','application/json','x-push-dispatch-token',tok),body:='{}'::jsonb,timeout_milliseconds:=55000);
END;$$;
REVOKE ALL ON FUNCTION reservation_agent_private.background_tick() FROM PUBLIC,anon,authenticated,service_role;
-- Schedule is installed on deployment after the Edge Function is active; default disabled.
NOTIFY pgrst,'reload schema';
COMMIT;

begin;

create or replace function public.schedule_employee_performance(p_location_id uuid,p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if crew_ops_private.manager(p_location_id) is not true then
  raise exception 'Management schedule access required.' using errcode='42501';
 end if;
 if public.closeout_is_member_for_tasks(p_location_id,p_user_id) is not true then
  raise exception 'Choose an active employee at this location.';
 end if;
 return jsonb_build_object(
  'badges',crew_ops_private.schedule_badge_collection(p_location_id,p_user_id)->'badges',
  'manager_reviews',(select jsonb_build_object('count',count(*),'total',sum(r.rating),'possible',10*count(*))
   from public.mod_staff_reviews r join public.mod_closeouts c on c.shift_id=r.shift_id
   join public.shifts s on s.id=r.shift_id and s.location_id=c.location_id
   where c.location_id=p_location_id and r.user_id=p_user_id and r.rating between 1 and 10),
  'missed_notices',(select coalesce(jsonb_object_agg(mission,issued),'{}'::jsonb) from (
   select mission,count(*) as issued from shift_quest_private.deadline_notices
   where location_id=p_location_id and user_id=p_user_id group by mission
  ) counts)
 );
end;
$$;


-- Calculate from current records so a late submission replaces the provisional zero.
create or replace function crew_ops_private.missing_closeout_sales(
 p_location uuid,p_user uuid,p_start date,p_end date
) returns jsonb language sql stable security definer set search_path='' as $$
 with service_dates as (
  select p_start+n as day
  from generate_series(0,least(p_end,((now() at time zone 'America/Chicago')-interval '4 hours')::date-1)-p_start) n
 ), missing as materialized (
  select d.day,r->>'id' as shift_id,r->>'role' as role,r->>'start' as starts_at
  from service_dates d cross join lateral jsonb_array_elements(crew_ops_private.day_rows(p_location,d.day)) r
  where now()>=staff_ops_private.cutoff(d.day)
   and r->>'user_id'=p_user::text and coalesce((r->>'assigned')::boolean,true)
   and (r->>'requires_closeout')::boolean is true and coalesce(r->>'id','') not like 'offday:%'
   and nullif(r->>'start','') is not null
   and not exists (
    select 1 from public.daily_closeouts c
    where c.location_id=p_location and c.user_id=p_user and c.closeout_date=d.day
     and c.status='submitted' and c.deleted_at is null
     and c.scheduled_start::time=((r->>'start')::timestamptz at time zone 'America/Chicago')::time
   )
 ), allocation as materialized (
  select day,shift_context_private.target_day(p_location,day) as plan
  from (select distinct day from missing) dates
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',m.shift_id,'date',m.day,'start',m.starts_at,
  'role',m.role,'sales',0,'target',(t->>'target')::numeric) order by m.day desc,m.starts_at,m.shift_id),'[]'::jsonb)
 from missing m join allocation a using(day)
 cross join lateral jsonb_array_elements(a.plan->'rows') t
 where (a.plan->>'ready')::boolean is true and t->>'shift_id'=m.shift_id
  and (t->>'target')::numeric>0;
$$;

revoke all on function crew_ops_private.missing_closeout_sales(uuid,uuid,date,date) from public,anon,authenticated;

create or replace function public.team_profile_details(p_location_id uuid,p_user_id uuid,p_start date,p_end date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;basic jsonb;activity jsonb:='{}'::jsonb;part jsonb;
begin
 -- The existing profile function enforces manager/self access and range validation.
 result:=public.team_employee_profile(p_location_id,p_user_id,p_start,p_end);
 basic:=public.team_profile_resolve(p_location_id,p_user_id,null);
 -- Match point overrides by account as well as location and entry key.
 -- Daily deduction keys can be shared by different employees.
 if to_regprocedure('public.points_source_entries(uuid)') is not null and to_regclass('public.point_entry_overrides') is not null then
  execute $query$
   select coalesce(jsonb_agg(jsonb_build_object('date',s.business_date,'points',coalesce(o.points,s.points),
    'description',s.description) order by s.business_date desc,s.entry_key),'[]'::jsonb)
   from public.points_source_entries($1) s left join public.point_entry_overrides o
    on o.location_id=$1 and o.user_id=s.user_id and o.entry_key=s.entry_key
   where s.user_id=$2 and s.business_date between $3 and $4
  $query$ into part using p_location_id,p_user_id,p_start,p_end;
  result:=result||jsonb_build_object('points',part);
 end if;

 if to_regclass('public.preshift_view_sessions') is not null then
  execute $query$
   select jsonb_build_object('posts_opened',count(distinct s.post_id),
    'visible_ms',coalesce(sum(s.visible_ms),0),'basis','recorded sessions')
   from public.preshift_view_sessions s join public.preshift_posts p on p.id=s.post_id
   where p.location_id=$1 and s.user_id=$2 and p.shift_date between $3 and $4 and p.deleted_at is null
  $query$ into part using p_location_id,p_user_id,p_start,p_end;
  activity:=activity||jsonb_build_object('reading',part);
  if to_regprocedure('preshift_points_private.viewed_ms(uuid,uuid,timestamptz)') is not null then
   execute $query$
    select jsonb_build_object('posts_opened',count(*),'visible_ms',coalesce(sum(preshift_points_private.viewed_ms(p.id,$2,now())),0),
     'basis','verified intervals and timestamp-supported sessions') from public.preshift_posts p
    where p.location_id=$1 and p.shift_date between $3 and $4 and p.deleted_at is null
     and exists(select 1 from public.preshift_view_sessions s where s.post_id=p.id and s.user_id=$2)
   $query$ into part using p_location_id,p_user_id,p_start,p_end;
   activity:=activity||jsonb_build_object('reading',part);
  end if;
  if coalesce((result->>'manager_view')::boolean,false) is not true then
   activity:=activity||jsonb_build_object('reading',(activity->'reading')-'visible_ms');
  end if;
 end if;
 if to_regclass('public.crew_messages') is not null then
  execute $query$
   select jsonb_build_object('messages',count(*)) from public.crew_messages
   where location_id=$1 and user_id=$2 and room_date between $3 and $4 and deleted_at is null
  $query$ into part using p_location_id,p_user_id,p_start,p_end;
  activity:=activity||jsonb_build_object('crew',part);
 end if;
 if to_regclass('public.purchase_receipts') is not null then
  execute $query$
   select jsonb_build_object('receipts',count(*),'known_total',coalesce(sum(total),0),
    'missing_totals',count(*) filter(where total is null),'captured',count(*) filter(where status='captured'),
    'recorded',count(*) filter(where status='recorded')) from public.purchase_receipts
   where location_id=$1 and user_id=$2 and purchase_date between $3 and $4
  $query$ into part using p_location_id,p_user_id,p_start,p_end;
  activity:=activity||jsonb_build_object('wallet',part);
 end if;
 return result||jsonb_build_object('photo',basic->'photo','activity',activity,
  'missing_closeout_sales',crew_ops_private.missing_closeout_sales(p_location_id,p_user_id,p_start,p_end));
end;$$;

CREATE OR REPLACE FUNCTION public.profile_performance_ranks(
 p_location_id uuid,p_user_id uuid,p_start date,p_end date
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $rank$
DECLARE
 cohort_role text;
 member record;
 profile jsonb;
 records jsonb:='[]'::jsonb;
 sales_score numeric;
 performance_score numeric;
 sales_count integer;
 paired_count integer;
 review_count integer;
 quiz_count integer;
 task_count numeric;
 reviews numeric;
 quiz_accuracy numeric;
 task_accuracy numeric;
 sales_reason text;
 performance_reason text;
 result jsonb;
 today date:=((now() AT TIME ZONE 'America/Chicago')-interval '4 hours')::date;
BEGIN
 IF auth.uid() IS NULL
 OR public.closeout_is_member(p_location_id) IS NOT TRUE
 OR public.mod_is_manager(p_location_id) IS NOT TRUE THEN
  RAISE EXCEPTION 'Management access required.' USING errcode='42501';
 END IF;
 IF p_start IS NULL OR p_end IS NULL OR p_end<p_start OR p_end-p_start>366 THEN
  RAISE EXCEPTION 'Choose a date range of at most one year.';
 END IF;
 -- Retain the existing profile permission checks.
 PERFORM public.team_profile_details(p_location_id,p_user_id,p_start,p_end);
 SELECT role::text INTO cohort_role FROM public.location_memberships
 WHERE location_id=p_location_id AND user_id=p_user_id AND status='active';
 IF cohort_role IS NULL THEN
  RAISE EXCEPTION 'Only active location members can be ranked.';
 END IF;
 IF (SELECT count(*) FROM public.location_memberships WHERE location_id=p_location_id
     AND status='active' AND role::text=cohort_role)>250 THEN
  RAISE EXCEPTION 'This role has too many accounts for this rank report.';
 END IF;
 FOR member IN SELECT DISTINCT user_id FROM public.location_memberships
  WHERE location_id=p_location_id AND status='active' AND role::text=cohort_role
 LOOP
  profile:=public.team_profile_details(p_location_id,member.user_id,p_start,p_end);
  IF coalesce((profile->>'manager_view')::boolean,false) IS NOT TRUE THEN
   RAISE EXCEPTION 'Management profile data was not returned; rankings are unavailable.';
  END IF;
  SELECT count(*),count(*) FILTER(WHERE (x->>'target')::numeric>0 AND x->>'sales' IS NOT NULL
     AND (x->>'sales')::numeric::text NOT IN ('NaN','Infinity','-Infinity')
     AND (x->>'target')::numeric::text NOT IN ('NaN','Infinity','-Infinity')),
   round(100*sum((x->>'sales')::numeric) FILTER(WHERE (x->>'target')::numeric>0)
    /nullif(sum((x->>'target')::numeric) FILTER(WHERE (x->>'target')::numeric>0)
     +coalesce((select sum((m->>'target')::numeric)
      from jsonb_array_elements(coalesce(profile->'missing_closeout_sales','[]'::jsonb)) m),0),0),2)
  INTO sales_count,paired_count,sales_score
  FROM jsonb_array_elements(coalesce(profile->'closeouts','[]'::jsonb)) x;
  sales_reason:='';
  IF sales_count<3 THEN sales_reason:='Needs at least three submitted closeouts.';
  ELSIF paired_count<>sales_count THEN sales_reason:='Some closeouts have missing sales or usable targets.';
  END IF;
  IF sales_reason<>'' THEN sales_score:=NULL;END IF;
  SELECT count(*),avg((x->>'rating')::numeric)/10 INTO review_count,reviews
  FROM jsonb_array_elements(coalesce(profile->'ratings','[]'::jsonb)) x
  WHERE (x->>'rating')::numeric BETWEEN 1 AND 10;
  SELECT count(*),sum((x->>'score')::numeric)/nullif(sum((x->>'total')::numeric),0)
  INTO quiz_count,quiz_accuracy
  FROM jsonb_array_elements(coalesce(profile->'quizzes','[]'::jsonb)) x
  WHERE (x->>'total')::numeric>0 AND (x->>'score')::numeric BETWEEN 0 AND (x->>'total')::numeric
   AND (x->>'total')::numeric::text NOT IN ('NaN','Infinity','-Infinity');
  SELECT coalesce(sum((x->>'total')::numeric),0),
   sum((x->>'completed')::numeric)/nullif(sum((x->>'total')::numeric),0)
  INTO task_count,task_accuracy
  FROM jsonb_array_elements(coalesce(profile->'tasks','[]'::jsonb)) x
  WHERE (x->>'active')::boolean IS TRUE AND (x->>'date')::date<today
   AND (x->>'total')::numeric>0 AND (x->>'completed')::numeric BETWEEN 0 AND (x->>'total')::numeric
   AND (x->>'total')::numeric::text NOT IN ('NaN','Infinity','-Infinity');
  performance_reason:=concat_ws(' ',
   CASE WHEN review_count<3 THEN 'Needs three valid manager reviews.' END,
   CASE WHEN quiz_count<3 THEN 'Needs three scored quiz attempts.' END,
   CASE WHEN task_count<10 THEN 'Needs ten active task items from prior service days.' END);
  performance_score:=CASE WHEN performance_reason='' THEN round(50*reviews+25*quiz_accuracy+25*task_accuracy,2) ELSE NULL END;
  records:=records||jsonb_build_array(jsonb_build_object('user_id',member.user_id,
   'sales',sales_score,'performance',performance_score,
   'sales_reason',sales_reason,'performance_reason',performance_reason));
 END LOOP;
 WITH rows AS (SELECT * FROM jsonb_to_recordset(records) AS r(user_id uuid,sales numeric,performance numeric,sales_reason text,performance_reason text)),
 chosen AS (SELECT * FROM rows WHERE user_id=p_user_id)
 SELECT jsonb_build_object('role',cohort_role,'cohort',(SELECT count(*) FROM rows),
  'sales',jsonb_build_object('score',c.sales,'reason',c.sales_reason,
   'eligible',(SELECT count(*) FROM rows WHERE sales IS NOT NULL),
   'rank',CASE WHEN c.sales IS NOT NULL THEN 1+(SELECT count(*) FROM rows WHERE sales>c.sales) END),
  'performance',jsonb_build_object('score',c.performance,'reason',c.performance_reason,
   'eligible',(SELECT count(*) FROM rows WHERE performance IS NOT NULL),
   'rank',CASE WHEN c.performance IS NOT NULL THEN 1+(SELECT count(*) FROM rows WHERE performance>c.performance) END))
 INTO result FROM chosen c;
 RETURN result;
END $rank$;

notify pgrst,'reload schema';
commit;

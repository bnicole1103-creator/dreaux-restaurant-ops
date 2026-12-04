begin;

create schema if not exists shift_quest_private;
revoke all on schema shift_quest_private from public,anon,authenticated;

create or replace function shift_quest_private.roster(p_location uuid,p_day date)
returns table(user_id uuid,role text) language sql stable set search_path='' as $$
 select distinct m.user_id,m.role::text
 from jsonb_array_elements(crew_ops_private.day_rows(p_location,p_day)) r
 join public.location_memberships m on m.location_id=p_location
  and m.user_id::text=r->>'user_id' and m.status='active'
 where coalesce((r->>'assigned')::boolean,true)
  and coalesce(r->>'id','') not like 'offday:%';
$$;

create or replace function shift_quest_private.quiz_author(p_quiz uuid,p_editor uuid)
returns uuid language sql stable set search_path='' as $$
 select coalesce((select actor from rebuild_private.quiz_versions
  where quiz_id=p_quiz order by version limit 1),p_editor);
$$;

create or replace function public.shift_quest_context(p_location_id uuid,p_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Location access required.' using errcode='42501';
 end if;
 if p_day is distinct from ((now() at time zone 'America/Chicago')-interval '4 hours')::date then
  raise exception 'Choose the current service day.';
 end if;
 return jsonb_build_object(
  'scheduled',exists(select 1 from shift_quest_private.roster(p_location_id,p_day) where user_id=auth.uid()),
  'own_posts',coalesce((select jsonb_agg(id) from public.preshift_posts
   where location_id=p_location_id and shift_date=p_day and deleted_at is null and author_id=auth.uid()),'[]'::jsonb),
  'own_quizzes',coalesce((select jsonb_agg(id) from public.daily_quizzes
   where location_id=p_location_id and quiz_date=p_day and published
    and shift_quest_private.quiz_author(id,updated_by)=auth.uid()),'[]'::jsonb)
 );
end;
$$;

-- Evaluate the staff member's feature rules without exposing staff-level results.
create or replace function shift_quest_private.allowed(p_location uuid,p_user uuid,p_role text,p_page text,p_section text)
returns boolean language sql stable set search_path='' as $$
 select coalesce((select (v->>'allowed')::boolean
 from public.app_page_access a cross join lateral jsonb_array_elements(a.rules) v
 where a.location_id=p_location and ((a.target_kind='user' and a.target=p_user::text)
  or (a.target_kind='role' and a.target=p_role))
  and v->>'page'=p_page and v->>'section'='*'
 order by (a.target_kind='user') desc limit 1),true)
 and coalesce((select (v->>'allowed')::boolean
 from public.app_page_access a cross join lateral jsonb_array_elements(a.rules) v
 where a.location_id=p_location and ((a.target_kind='user' and a.target=p_user::text)
  or (a.target_kind='role' and a.target=p_role))
  and v->>'page'=p_page and v->>'section'=p_section
 order by (a.target_kind='user') desc limit 1),true);
$$;

create or replace function public.crew_quest_progress(p_location_id uuid,p_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 starts timestamptz := (p_day+time '04:00') at time zone 'America/Chicago';
 ends timestamptz := ((p_day+1)+time '04:00') at time zone 'America/Chicago';
 allocation jsonb;
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true
  or (public.app_access_allowed(p_location_id,'schedule','crew') is not true
   and public.app_access_allowed(p_location_id,'schedule','chat') is not true) then
  raise exception 'Crew schedule or chat access required.' using errcode='42501';
 end if;
 if p_day is null or abs(p_day-(now() at time zone 'America/Chicago')::date)>366 then
  raise exception 'Choose a date within one year.';
 end if;
 -- The allocation can be unavailable before service setup. Other missions still load.
 allocation:=shift_context_private.target_day(p_location_id,p_day);
 return (
  with roster as materialized (select * from shift_quest_private.roster(p_location_id,p_day)),
  posts as (select p.id,p.author_id,p.created_at,r.required,r.required_from
   from public.preshift_posts p left join public.preshift_minute_requirements r on r.post_id=p.id
   where p.location_id=p_location_id and p.shift_date=p_day and p.deleted_at is null),
  quizzes as (select id,shift_quest_private.quiz_author(id,updated_by) author
   from public.daily_quizzes where location_id=p_location_id and quiz_date=p_day and published),
  challenge as (select game_id,starts_at,ends_at from public.restaurant_daily_challenges
   where location_id=p_location_id and archived_at is null and starts_at<ends
    and starts_at<=now() and ends_at>starts
    and (ends<=now() or ends_at>now() or exists (
     select 1 from public.restaurant_game_rounds g where g.location_id=p_location_id
      and g.game_id=restaurant_daily_challenges.game_id and g.business_date=p_day and g.source='daily_challenge'
    ))
   order by starts_at desc,id limit 1),
  mission_items as (
   select 'preshift' mission,s.user_id,preshift_points_private.viewed_ms(p.id,s.user_id,
     case when p.required and d.due>=policy.effective_at+interval '60 seconds'
       and greatest(p.required_from,p.created_at)<=d.due-interval '60 seconds'
       then least(now(),d.due) else now() end)>=60000 done
   from roster s cross join posts p
   left join public.preshift_minute_policy policy on policy.location_id=p_location_id
   cross join lateral (select preshift_points_private.view_deadline(p_location_id,s.user_id,p_day) due) d
   where p.author_id is distinct from s.user_id
    and shift_quest_private.allowed(p_location_id,s.user_id,s.role,'posts','feed')
    and shift_quest_private.allowed(p_location_id,s.user_id,s.role,'home','posts')
   union all
   select 'quiz',s.user_id,exists(select 1 from public.daily_quiz_attempts a where a.quiz_id=q.id and a.user_id=s.user_id)
   from roster s cross join quizzes q where q.author is distinct from s.user_id
    and shift_quest_private.allowed(p_location_id,s.user_id,s.role,'quizzes','published')
    and shift_quest_private.allowed(p_location_id,s.user_id,s.role,'home','quiz')
   union all
   select 'tasks',s.user_id,(
    select count(*) from public.staff_task_checks c where c.run_id=r.id and c.user_id=s.user_id
     and c.item_index between 0 and jsonb_array_length(r.items)-1
   )=jsonb_array_length(r.items)
   from roster s join public.staff_task_assignees a on a.user_id=s.user_id and a.active
   join public.staff_task_runs r on r.id=a.run_id and r.location_id=p_location_id and r.business_date=p_day and r.cancelled_at is null
   where jsonb_array_length(r.items)>0
    and shift_quest_private.allowed(p_location_id,s.user_id,s.role,'tasks','mine')
    and shift_quest_private.allowed(p_location_id,s.user_id,s.role,'home','tasks')
   union all
   select 'sales',s.user_id,coalesce((select sum(c.net_sales) from public.daily_closeouts c
    where c.location_id=p_location_id and c.closeout_date=p_day and c.user_id=s.user_id
     and c.status='submitted' and c.deleted_at is null),0)>=target.amount
   from roster s left join public.team_schedule_links link on link.location_id=p_location_id and link.user_id=s.user_id
   cross join lateral (select sum((r->>'target')::numeric) amount
    from jsonb_array_elements(coalesce(allocation->'rows','[]'::jsonb)) r
    where r->>'employee_key' in ('app:'||s.user_id::text,link.employee_key)) target
   where (allocation->>'ready')::boolean and target.amount>0
    and shift_quest_private.allowed(p_location_id,s.user_id,s.role,'home','targets')
    and shift_quest_private.allowed(p_location_id,s.user_id,s.role,'closeout','staff')
   union all
   select 'challenge',s.user_id,exists(select 1 from public.restaurant_game_rounds g
    where g.location_id=p_location_id and g.user_id=s.user_id and g.business_date=p_day
     and g.source='daily_challenge' and g.game_id=c.game_id and g.completed_at>=c.starts_at and g.completed_at<c.ends_at)
   from roster s cross join challenge c
   where case when c.game_id='floor' then shift_quest_private.allowed(p_location_id,s.user_id,s.role,'floor','sections')
    else shift_quest_private.allowed(p_location_id,s.user_id,s.role,'training',
     case when c.game_id in ('order','match','switch') then 'food' else 'service' end) end
  ), per_person as (
   select mission,user_id,bool_and(done) as done from mission_items group by mission,user_id
  )
  select jsonb_build_object('scheduled',(select count(*) from roster),
    'missions',coalesce((select jsonb_object_agg(mission,jsonb_build_object('assigned',assigned,'done',done))
     from (select mission,count(*) assigned,count(*) filter(where done) done from per_person group by mission) totals),'{}'::jsonb))
 );
end;
$$;

revoke all on all functions in schema shift_quest_private from public,anon,authenticated;
revoke all on function public.shift_quest_context(uuid,date),public.crew_quest_progress(uuid,date) from public,anon,authenticated;
grant execute on function public.shift_quest_context(uuid,date),public.crew_quest_progress(uuid,date) to authenticated;
notify pgrst,'reload schema';
commit;

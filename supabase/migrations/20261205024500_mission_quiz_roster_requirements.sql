begin;

-- A quiz is required if it is checked on any confirmed shift that day.
-- Before a roster is confirmed, retain the existing scheduled-staff default.
create or replace function shift_quest_private.quiz_required(p_location uuid,p_day date,p_user uuid)
returns boolean language sql stable set search_path='' as $$
 select case when staff_ops_private.roster_ready(p_location,p_day) then exists(
  select 1 from public.staff_scheduled_shifts s
  where s.location_id=p_location and s.business_date=p_day and s.user_id=p_user and s.requires_quiz
 ) else true end
$$;

revoke all on function shift_quest_private.quiz_required(uuid,date,uuid) from public,anon,authenticated;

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
  'quiz_required',shift_quest_private.quiz_required(p_location_id,p_day,auth.uid()),
  'own_posts',coalesce((select jsonb_agg(id) from public.preshift_posts
   where location_id=p_location_id and shift_date=p_day and deleted_at is null and author_id=auth.uid()),'[]'::jsonb),
  'own_quizzes',coalesce((select jsonb_agg(id) from public.daily_quizzes
   where location_id=p_location_id and quiz_date=p_day and published
    and shift_quest_private.quiz_author(id,updated_by)=auth.uid()),'[]'::jsonb)
 );
end;
$$;

create or replace function shift_quest_private.progress(p_location_id uuid,p_day date)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 starts timestamptz := (p_day+time '04:00') at time zone 'America/Chicago';
 ends timestamptz := ((p_day+1)+time '04:00') at time zone 'America/Chicago';
 allocation jsonb;
begin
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
    and shift_quest_private.quiz_required(p_location_id,p_day,s.user_id)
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
    'people',coalesce((select jsonb_agg(jsonb_build_object(
     'mission',s.mission,'user_id',s.user_id,'done',coalesce(s.done,false),
     'name',coalesce(nullif(btrim(p.full_name),''),'Crew member'))
     order by p.full_name,s.user_id)
     from per_person s join public.profiles p on p.id=s.user_id),'[]'::jsonb),
    'missions',coalesce((select jsonb_object_agg(mission,jsonb_build_object('assigned',assigned,'done',done))
     from (select mission,count(*) assigned,count(*) filter(where done) done from per_person group by mission) totals),'{}'::jsonb))
 );
end;
$$;

notify pgrst,'reload schema';
commit;

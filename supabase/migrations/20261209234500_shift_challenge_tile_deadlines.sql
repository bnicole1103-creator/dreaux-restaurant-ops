begin;

create or replace function public.shift_quest_context(p_location_id uuid,p_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 caller uuid:=auth.uid();
 first_start timestamptz;
 service_cutoff timestamptz;
 task_cutoff timestamptz;
 needs_staff_closeout boolean;
 needs_manager_closeout boolean;
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Location access required.' using errcode='42501';
 end if;
 if p_day is distinct from ((now() at time zone 'America/Chicago')-interval '4 hours')::date then
  raise exception 'Choose the current service day.';
 end if;
 service_cutoff:=staff_ops_private.cutoff(p_day);
 select min(nullif(r->>'start','')::timestamptz),
  coalesce(bool_or(required and not management_shift),false),
  coalesce(bool_or(required and management_shift),false)
 into first_start,needs_staff_closeout,needs_manager_closeout
 from jsonb_array_elements(crew_ops_private.day_rows(p_location_id,p_day)) r
 cross join lateral (
  select coalesce((r->>'requires_closeout')::boolean,false) required,
   coalesce(r->>'role' ~* '(manager|management|owner)',false) management_shift
 ) flags
 where r->>'user_id'=caller::text and coalesce((r->>'assigned')::boolean,true)
  and coalesce(r->>'id','') not like 'offday:%';

 -- Show the earliest outstanding list deadline. Match the manager's opening-list rule.
 with task_deadlines as (
  select case when t.phase='Opening' and (
     t.due_at is null or (t.operations_auto and t.due_at=service_cutoff)
    ) then greatest(first_start,(to_jsonb(t)->>'available_at')::timestamptz)+interval '90 minutes'
    else coalesce(t.due_at,service_cutoff) end due_at,
   (select count(*) from public.staff_task_checks c
    where c.run_id=t.id and c.user_id=caller
      and c.item_index between 0 and jsonb_array_length(t.items)-1)=jsonb_array_length(t.items) done
  from public.staff_task_assignees a
  join public.staff_task_runs t on t.id=a.run_id
  where a.user_id=caller and a.active and t.location_id=p_location_id
   and t.business_date=p_day and t.cancelled_at is null and jsonb_array_length(t.items)>0
 )
 select coalesce(min(due_at) filter(where not done),min(due_at)) into task_cutoff from task_deadlines;

 return jsonb_build_object(
  'start_work_due',first_start+interval '60 minutes',
  'tasks_due',task_cutoff,
  'service_cutoff',service_cutoff,
  'ended_challenge',(select jsonb_build_object('game_id',c.game_id,'ends_at',c.ends_at)
   from public.restaurant_daily_challenges c
   where c.location_id=p_location_id and c.archived_at is null and c.ends_at<=now()
    and c.ends_at>((p_day+time '04:00') at time zone 'America/Chicago')
   order by c.ends_at desc,c.id limit 1),
  'staff_closeout',jsonb_build_object('required',needs_staff_closeout,'done',exists(
   select 1 from public.daily_closeouts c where c.location_id=p_location_id and c.closeout_date=p_day
    and c.user_id=caller and c.status='submitted' and c.deleted_at is null)),
  'manager_closeout',jsonb_build_object('required',needs_manager_closeout,'done',exists(
   select 1 from public.mod_closeouts c join public.shifts s on s.id=c.shift_id
   where c.location_id=p_location_id and s.location_id=p_location_id and s.shift_date=p_day and c.submitted_by=caller)),
  'disposal',jsonb_build_object('required',exists(
    select 1 from public.disposal_requirements d where d.location_id=p_location_id and d.business_date=p_day
     and d.user_id=caller and d.active),
   'done',staff_ops_private.disposal_completed(p_location_id,p_day,caller)),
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

notify pgrst,'reload schema';
commit;

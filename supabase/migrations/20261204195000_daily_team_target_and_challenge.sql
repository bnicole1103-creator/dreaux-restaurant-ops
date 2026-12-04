begin;

create table if not exists public.sales_target_team_goals (
 location_id uuid not null references public.locations(id) on delete cascade,
 target_date date not null,
 target numeric(12,2) not null check (target >= 0),
 updated_by uuid not null,
 updated_at timestamptz not null default now(),
 primary key(location_id,target_date)
);
alter table public.sales_target_team_goals enable row level security;
revoke all on public.sales_target_team_goals from public,anon,authenticated;

create or replace function sales_month_private.manual_team_goal(p_location uuid,p_date date)
returns numeric language sql stable security definer set search_path='' as $$
 select target from public.sales_target_team_goals where location_id=p_location and target_date=p_date
$$;
revoke all on function sales_month_private.manual_team_goal(uuid,date) from public,anon,authenticated;

do $patch$
declare
 signature text;
 original text;
 updated text;
 expression constant text := 'team_cents\s*:=\s*round\(total\s*/\s*6\s*\*\s*\(1\s*\+\s*settings.growth_percent\s*/\s*100\)\s*\*\s*100\)';
 missing_history constant text := 'if\s+total\s+is\s+null\s+then';
 old_badge constant text := $badge$'🏆 I cleared my Shift Quest!' = any(string_to_array(replace(m.body,chr(13),''),chr(10)))$badge$;
 new_badge constant text := $badge$string_to_array(replace(m.body,chr(13),''),chr(10)) && array['🏆 I cleared my Shift Quest!','🏆 I cleared my Shift Challenge!']$badge$;
begin
 foreach signature in array array['sales_month_private.targets_before_dining(uuid,date)','closeout_fix_private.targets_before_personal(uuid,date)'] loop
  original:=pg_get_functiondef(signature::regprocedure);
  if position('sales_month_private.manual_team_goal(' in original)>0 then continue;end if;
  if (select count(*) from regexp_matches(original,expression,'gi'))<>1
     or (select count(*) from regexp_matches(original,missing_history,'gi'))<>1 then
   raise exception 'Unexpected team goal calculation in %.',signature;
  end if;
  updated:=regexp_replace(original,expression,'team_cents:=round(coalesce(sales_month_private.manual_team_goal(p_location,p_date),total/6*(1+settings.growth_percent/100))*100)','gi');
  updated:=regexp_replace(updated,missing_history,'if total is null and sales_month_private.manual_team_goal(p_location,p_date) is null then','gi');
  execute updated;
 end loop;

 original:=pg_get_functiondef('public.crew_badge_wall(uuid,date)'::regprocedure);
 if position(new_badge in original)=0 then
  if position(old_badge in original)=0 then raise exception 'Unexpected challenge badge lookup.';end if;
  execute replace(original,old_badge,new_badge);
 end if;

 if to_regprocedure('sales_month_private.inputs_before_manual_team_goal(uuid,date)') is null then
  alter function public.sales_target_inputs(uuid,date) set schema sales_month_private;
  alter function sales_month_private.sales_target_inputs(uuid,date) rename to inputs_before_manual_team_goal;
 end if;
end $patch$;

create or replace function public.sales_target_inputs(p_location_id uuid,p_date date)
returns jsonb language sql stable security definer set search_path='' as $$
 select sales_month_private.inputs_before_manual_team_goal(p_location_id,p_date)
   ||jsonb_build_object('team_goal_override',sales_month_private.manual_team_goal(p_location_id,p_date))
$$;

create or replace function public.sales_target_team_goal_save(p_location_id uuid,p_date date,p_target numeric,p_previous numeric)
returns void language plpgsql security definer set search_path='' as $$
declare allocation jsonb;
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true
    or public.mod_is_manager(p_location_id) is not true
    or public.app_access_allowed(p_location_id,'settings','sales') is not true then
  raise exception 'Sales target management access required.' using errcode='42501';
 end if;
 if p_date is null or (p_target is not null and (p_target not between 0 and 9999999999.99 or p_target<>round(p_target,2))) then
  raise exception 'Enter a valid team goal in dollars and cents.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('closeout-target:'||p_location_id::text||':'||p_date::text,0));
 if exists(select 1 from public.closeout_target_days where location_id=p_location_id and target_date=p_date) then
  raise exception 'This team goal is locked by a submitted closeout.';
 end if;
 if sales_month_private.manual_team_goal(p_location_id,p_date) is distinct from p_previous then
  raise exception 'The manual goal changed on another device. Reload sales targets and try again.';
 end if;
 if p_target is null then
  delete from public.sales_target_team_goals where location_id=p_location_id and target_date=p_date;
 else
  insert into public.sales_target_team_goals(location_id,target_date,target,updated_by)
  values(p_location_id,p_date,p_target,auth.uid())
  on conflict(location_id,target_date) do update set target=excluded.target,updated_by=excluded.updated_by,updated_at=now();
 end if;
 allocation:=shift_context_private.target_day(p_location_id,p_date);
 if p_target is not null or allocation->>'individual_balance'='invalid_manual_targets' then
  if coalesce((allocation->>'ready')::boolean,false) is false then
   raise exception '%',coalesce(allocation->>'reason','The target could not be allocated.');
  end if;
 end if;
end $$;

revoke all on function sales_month_private.inputs_before_manual_team_goal(uuid,date),
 public.sales_target_inputs(uuid,date),public.sales_target_team_goal_save(uuid,date,numeric,numeric) from public,anon,authenticated;
grant execute on function public.sales_target_inputs(uuid,date),public.sales_target_team_goal_save(uuid,date,numeric,numeric) to authenticated;
notify pgrst,'reload schema';
commit;

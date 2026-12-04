begin;

-- The saved hours and pool map share a row. Keep per-shift pool overrides
-- for unchanged positions and let the existing roster writer resolve changed ones.
do $$
begin
 if to_regprocedure('roster_work_private.apply_day_before_target_role_refresh(uuid,date,jsonb)') is null then
  alter function roster_work_private.apply_day_before(uuid,date,jsonb)
   rename to apply_day_before_target_role_refresh;
 end if;
end;
$$;

create or replace function roster_work_private.apply_day_before(
 p_location uuid,p_day date,p_rows jsonb
) returns void language plpgsql security definer set search_path='' as $$
declare
 prior_rows jsonb;
 changed_ids text[];
begin
 select rows into prior_rows
 from public.crew_schedule_overrides
 where location_id=p_location and business_date=p_day;
 if prior_rows is null then
  select rows into prior_rows
  from public.sales_target_rosters
  where location_id=p_location and target_date=p_day;
 end if;

 select array_agg(distinct new_row->>'id') into changed_ids
 from jsonb_array_elements(coalesce(prior_rows,'[]'::jsonb)) old_row
 join jsonb_array_elements(p_rows) new_row on old_row->>'id'=new_row->>'id'
 where lower(btrim(old_row->>'role')) is distinct from lower(btrim(new_row->>'role'));

 if changed_ids is not null then
  update public.sales_target_day_overrides
  set overrides=overrides-changed_ids
  where location_id=p_location and target_date=p_day;
 end if;
 perform roster_work_private.apply_day_before_target_role_refresh(p_location,p_day,p_rows);
end;
$$;

revoke all on function roster_work_private.apply_day_before(uuid,date,jsonb),
 roster_work_private.apply_day_before_target_role_refresh(uuid,date,jsonb)
 from public,anon,authenticated;
commit;

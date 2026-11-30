begin;

alter table public.staff_task_templates
  add column if not exists weekday integer,
  add column if not exists due_time time,
  add column if not exists assignment_positions text[];

create or replace function public.staff_tasks_save_priority_preset(
  p_location_id uuid, p_id uuid, p_version integer, p_title text, p_position text,
  p_phase text, p_items jsonb, p_reviewed boolean, p_weekday integer, p_due time,
  p_assignment_positions text[]
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  preset_id uuid;
begin
  if public.staff_tasks_can_manage(p_location_id) is not true then
    raise exception 'Task management access required.' using errcode='42501';
  end if;
  if p_weekday is not null and p_weekday not between 0 and 6 then
    raise exception 'Choose a valid weekday.';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Enter a task list.';
  end if;
  if jsonb_array_length(p_items) not between 1 and 8 or p_reviewed is not true then
    raise exception 'Review the checklist and enter 1–8 tasks.';
  end if;
  if p_assignment_positions is not null and (
    array_ndims(p_assignment_positions) is distinct from 1
    or cardinality(p_assignment_positions) not between 1 and 30
    or exists (
      select 1 from unnest(p_assignment_positions) as roles(role)
      where role is null or length(btrim(role)) not between 1 and 100
    )
    or exists (
      select 1 from unnest(p_assignment_positions) as roles(role)
      group by lower(btrim(role)) having count(*) > 1
    )
  ) then
    raise exception 'Choose distinct positions in priority order.';
  end if;

  preset_id := public.staff_tasks_save_template(
    p_location_id, p_id, p_version, p_title, p_position, p_phase, p_items, p_reviewed
  );
  update public.staff_task_templates
  set weekday=p_weekday, due_time=p_due, assignment_positions=p_assignment_positions
  where id=preset_id and location_id=p_location_id;
  return preset_id;
end;
$$;

revoke all on function public.staff_tasks_save_priority_preset(uuid,uuid,integer,text,text,text,jsonb,boolean,integer,time,text[]) from public,anon,authenticated;
grant execute on function public.staff_tasks_save_priority_preset(uuid,uuid,integer,text,text,text,jsonb,boolean,integer,time,text[]) to authenticated;

commit;

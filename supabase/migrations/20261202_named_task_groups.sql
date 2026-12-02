begin;

alter table public.staff_task_templates
 add column if not exists assignment_group text;

create or replace function public.staff_tasks_save_grouped_preset(
 p_location_id uuid, p_id uuid, p_version integer, p_title text, p_position text,
 p_phase text, p_items jsonb, p_reviewed boolean, p_weekday integer, p_due time,
 p_assignment_positions text[], p_assignment_group text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
 preset_id uuid;
 group_name text := nullif(btrim(p_assignment_group),'');
begin
 if length(group_name) > 100 then
  raise exception 'Use up to 100 characters for a task group name.';
 end if;

 preset_id := public.staff_tasks_save_priority_preset(
  p_location_id,p_id,p_version,p_title,p_position,p_phase,p_items,p_reviewed,
  p_weekday,p_due,p_assignment_positions
 );

 update public.staff_task_templates
 set assignment_group=group_name
 where id=preset_id and location_id=p_location_id;

 return preset_id;
end;
$$;

revoke all on function public.staff_tasks_save_grouped_preset(uuid,uuid,integer,text,text,text,jsonb,boolean,integer,time,text[],text) from public,anon,authenticated;
grant execute on function public.staff_tasks_save_grouped_preset(uuid,uuid,integer,text,text,text,jsonb,boolean,integer,time,text[],text) to authenticated;
notify pgrst,'reload schema';

commit;

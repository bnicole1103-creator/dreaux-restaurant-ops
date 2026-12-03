begin;

create or replace function public.staff_tasks_set_preset_group(
 p_location_id uuid, p_presets jsonb, p_assignment_group text
) returns integer language plpgsql security definer set search_path='' as $$
declare
 group_name text := nullif(btrim(p_assignment_group),'');
 updated integer;
begin
 if public.staff_tasks_can_manage(p_location_id) is not true then
  raise exception 'Task management access required.' using errcode='42501';
 end if;
 perform public.app_access_assert(p_location_id,'tasks','presets');

 if jsonb_typeof(p_presets) is distinct from 'array' then
  raise exception 'Select checklist presets.';
 end if;
 if jsonb_array_length(p_presets) not between 1 and 200 then
  raise exception 'Select between 1 and 200 presets.';
 end if;
 if length(group_name)>100 then
  raise exception 'Use up to 100 characters for a task group name.';
 end if;

 update public.staff_task_templates as template
 set assignment_group=group_name, version=template.version+1, updated_at=now()
 from jsonb_to_recordset(p_presets) as selected(id uuid, version integer)
 where template.id=selected.id and template.version=selected.version
  and template.location_id=p_location_id and template.active;
 get diagnostics updated = row_count;
 if updated <> jsonb_array_length(p_presets) then
  raise exception 'One or more selected presets changed. Refresh the presets and select them again.';
 end if;
 return updated;
end;
$$;

revoke all on function public.staff_tasks_set_preset_group(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.staff_tasks_set_preset_group(uuid,jsonb,text) to authenticated;
notify pgrst,'reload schema';

commit;

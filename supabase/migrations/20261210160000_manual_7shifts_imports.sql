begin;

alter table crew_ops_private.official_locations
 add column if not exists imports_paused boolean not null default false;

-- The existing clients use this RPC to decide whether to skip an import.
create or replace function public.official_schedule_enabled(p_location_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select public.closeout_is_member(p_location_id) is true
  and exists(select 1 from crew_ops_private.official_locations o
   where o.location_id=p_location_id and o.imports_paused)
$$;

create or replace function crew_ops_private.block_external_schedule_sync()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if coalesce(current_setting('crew_ops.local_apply',true),'')<>'on'
  and exists(select 1 from crew_ops_private.official_locations o
   where o.location_id=new.location_id and o.imports_paused)
 then return null; end if;
 return new;
end;
$$;

create or replace function public.set_7shifts_imports_paused(p_location_id uuid,p_paused boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if crew_ops_private.manager(p_location_id) is not true then
  raise exception 'Management schedule access required.' using errcode='42501';
 end if;
 if p_paused is null then raise exception 'Choose whether to pause 7shifts imports.'; end if;
 -- Serialize with weekly publication, which only inserts the location row if missing.
 perform pg_advisory_xact_lock(hashtextextended('official-schedule:'||p_location_id::text,0));
 insert into crew_ops_private.official_locations(location_id,activated_by,imports_paused)
 values(p_location_id,auth.uid(),p_paused)
 on conflict(location_id) do update set imports_paused=excluded.imports_paused;
end;
$$;

revoke all on function public.set_7shifts_imports_paused(uuid,boolean) from public,anon,authenticated;
grant execute on function public.set_7shifts_imports_paused(uuid,boolean) to authenticated;
notify pgrst,'reload schema';
commit;

begin;

create or replace function public.floor_open_shift(
  p_location_id uuid, p_shift_id uuid, p_shift_name text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  service_day date := ((now() at time zone 'America/Chicago') - interval '4 hours')::date;
  shift_row public.shifts%rowtype;
  organization uuid;
  shift_label text := btrim(p_shift_name);
begin
  if public.walkin_can_manage(p_location_id) is not true then
    raise exception 'Host or floor management access is required to open a shift.' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('closeout-shift:'||p_location_id::text||':'||service_day::text,0));

  if p_shift_id is not null then
    select * into shift_row from public.shifts
      where id=p_shift_id and location_id=p_location_id and shift_date=service_day
      for update;
    if not found or shift_row.status not in ('scheduled','open') then
      raise exception 'Choose a scheduled shift for the current service day.';
    end if;
  else
    if shift_label is null or length(shift_label) not between 1 and 100 then
      raise exception 'Choose a valid shift name.';
    end if;
    select * into shift_row from public.shifts
      where location_id=p_location_id and shift_date=service_day
        and lower(btrim(shift_name))=lower(shift_label) and status in ('scheduled','open')
      order by (status='open') desc, created_at, id limit 1 for update;
  end if;

  if shift_row.id is null then
    select organization_id into strict organization from public.locations where id=p_location_id;
    insert into public.shifts(organization_id,location_id,shift_date,shift_name,status,opened_by,opened_at)
    values(organization,p_location_id,service_day,shift_label,'open',auth.uid(),now())
    returning * into shift_row;
  elsif shift_row.status='scheduled' then
    update public.shifts set status='open', opened_by=auth.uid(), opened_at=now()
      where id=shift_row.id returning * into shift_row;
  end if;

  return jsonb_build_object('id',shift_row.id,'organization_id',shift_row.organization_id,
    'location_id',shift_row.location_id,'shift_date',shift_row.shift_date,
    'shift_name',shift_row.shift_name,'status',shift_row.status);
end;
$$;

revoke all on function public.floor_open_shift(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.floor_open_shift(uuid,uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;

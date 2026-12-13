begin;
create or replace function public.floor_edit_reservation(
  p_location_id uuid, p_id uuid, p_version integer, p_guest_name text,
  p_time time, p_phone text, p_email text, p_party_size integer,
  p_table_ids uuid[], p_server_id uuid, p_notes text
) returns void language plpgsql security definer set search_path='' as $$
declare
  prior public.reservations;
  saved public.reservations;
  previous_ids uuid[];
  ids uuid[] := coalesce(p_table_ids, '{}'::uuid[]);
  inventory_changed boolean;
  cfg jsonb;
  opens timestamp;
  closes timestamp;
  arrival timestamp;
  snapshot jsonb;
begin
  if auth.uid() is null or p_location_id is null
    or public.closeout_is_member(p_location_id) is not true
    or public.app_access_allowed(p_location_id,'floor','reservations') is not true
    or not exists (
      select 1 from public.location_memberships m
      join public.profiles p on p.id=m.user_id
      where m.user_id=auth.uid() and m.location_id=p_location_id
        and m.status='active' and p.is_active is true
    ) then
    raise exception 'Active staff with Floor reservation access required.' using errcode='42501';
  end if;
  perform reservation_flow_private.lock_edits(p_location_id);
  select * into prior from public.reservations
    where id=p_id and location_id=p_location_id for update;
  if not found or prior.reservation_date is distinct from
      ((now() at time zone 'America/Chicago') - interval '4 hours')::date
    or lower(trim(coalesce(prior.status,''))) in
      ('seated','completed','departed','cancelled','canceled','removed','expired','no_show','no show')
    or to_jsonb(prior)->>'deleted_at' is not null then
    raise exception 'Choose an active reservation for this service day.';
  end if;
  if p_version is null or prior.edit_version is distinct from p_version then
    raise exception 'This reservation changed. Reopen Edit to see the latest details.';
  end if;
  if length(trim(coalesce(p_guest_name,''))) not between 1 and 200
    or p_party_size is null or p_party_size not between 1 and 500
    or length(p_phone)>100 or length(p_email)>250 or length(p_notes)>4000 then
    raise exception 'Review the guest name, contact details, notes and party size.';
  end if;
  if p_server_id is not null and p_server_id is distinct from prior.assigned_server_id
    and not exists(select 1 from public.location_memberships m join public.profiles p on p.id=m.user_id
      where m.user_id=p_server_id and m.location_id=p_location_id and m.status='active' and p.is_active) then
    raise exception 'Choose an active server at this location.';
  end if;
  previous_ids := case when cardinality(prior.table_ids)>0 then prior.table_ids
    when prior.table_id is not null then array[prior.table_id] else '{}'::uuid[] end;
  inventory_changed := p_time is distinct from prior.reservation_time or p_party_size<>prior.party_size;
  if inventory_changed then
    cfg := capacity_private.effective_config(p_location_id,prior.reservation_date);
    opens := prior.reservation_date+(cfg->>'open')::time;
    closes := prior.reservation_date+(cfg->>'close')::time;
    arrival := prior.reservation_date+p_time;
    if closes<=opens then
      closes := closes+interval '1 day';
      if arrival<opens then arrival := arrival+interval '1 day'; end if;
    end if;
    if arrival is null or opens is null or closes is null or (cfg->>'closed')::boolean
      or arrival<opens or arrival>closes-interval '15 minutes' then
      raise exception 'Choose an arrival during service, at least 15 minutes before closing.';
    end if;
  end if;

  update public.reservations set guest_name=trim(p_guest_name), reservation_time=p_time,
    phone=nullif(trim(p_phone),''), email=nullif(trim(p_email),''), party_size=p_party_size,
    notes=nullif(trim(p_notes),''), assigned_server_id=p_server_id,
    table_id=case when ids=previous_ids then prior.table_id else ids[1] end,
    table_ids=case when ids=previous_ids then prior.table_ids else ids end,
    table_name=case when cardinality(ids)=0 and ids<>previous_ids then null else prior.table_name end,
    edit_version=edit_version+1
    where location_id=p_location_id and id=p_id returning * into saved;

  if cardinality(ids)>0 and (inventory_changed or ids<>previous_ids) then
    snapshot := public.reservation_capacity_load(p_location_id,prior.reservation_date);
    perform reservation_flow_private.save_reservation_tables(
      p_location_id,p_id,saved.edit_version,snapshot->>'fingerprint',ids,false);
    select * into strict saved from public.reservations where id=p_id and location_id=p_location_id;
  end if;
  insert into public.reservation_edit_audit(location_id,reservation_id,changed_by,before_record,after_record)
    values(p_location_id,p_id,auth.uid(),to_jsonb(prior),to_jsonb(saved));
end;
$$;

revoke all on function public.floor_edit_reservation(uuid,uuid,integer,text,time,text,text,integer,uuid[],uuid,text) from public,anon;
grant execute on function public.floor_edit_reservation(uuid,uuid,integer,text,time,text,text,integer,uuid[],uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;

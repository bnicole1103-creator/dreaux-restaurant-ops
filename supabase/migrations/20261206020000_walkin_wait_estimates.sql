begin;

create or replace function public.walkin_wait_snapshot(p_location_id uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 config jsonb;
 opens timestamptz;
 closes timestamptz;
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Active location membership required.' using errcode='42501';
 end if;
 if p_day is distinct from ((now() at time zone 'America/Chicago') - interval '4 hours')::date
 or not exists(select 1 from public.shifts where location_id=p_location_id and shift_date=p_day and status='open') then
  return null;
 end if;
 config := capacity_private.block_config(p_location_id,p_day);
 if config is null or coalesce((config->>'closed')::boolean,false) then return null; end if;
 opens := (p_day + (config->>'open')::time) at time zone 'America/Chicago';
 closes := ((p_day + case when (config->>'close')::time <= (config->>'open')::time then 1 else 0 end)
   + (config->>'close')::time) at time zone 'America/Chicago';

 return jsonb_build_object(
  'now',extract(epoch from now())/60,'open',extract(epoch from opens)/60,'close',extract(epoch from closes)/60,
  'config',config,
  'blocks', (select coalesce(jsonb_agg(jsonb_build_object('scope',b->'scope','starts_at',b->'starts_at','ends_at',b->'ends_at','tableIds',b->'tableIds')),'[]')
   from jsonb_array_elements(capacity_private.block_rows(p_location_id,least(now(),opens),closes+interval '12 hours')) b),
  'tables',(select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.table_name,'seats',t.seat_count,'room',r.id,'roomName',r.name) order by t.id),'[]')
   from public.floor_tables t join public.rooms r on r.id=t.room_id and r.location_id=p_location_id
   where t.location_id=p_location_id and t.is_active and r.is_active),
  'bookings',(select coalesce(jsonb_agg(booking order by booking->>'id'),'[]') from (
   select jsonb_build_object('id',r.id,'name','Reservation','party',r.party_size,'start',extract(epoch from arrival.at)/60,
    'end',extract(epoch from arrival.at)/60+coalesce(l.minutes,(config->>'duration')::int),
    'tableIds',case when jsonb_typeof(to_jsonb(r)->'table_ids')='array' and to_jsonb(r)->'table_ids'<>'[]' then to_jsonb(r)->'table_ids'
      when r.table_id is not null then jsonb_build_array(r.table_id) else '[]'::jsonb end,
    'room',coalesce(to_jsonb(r)->>'dining_area',''),'version',0) as booking
   from public.reservations r left join capacity_private.lengths l on l.reservation_id=r.id
   cross join lateral (select (r.reservation_date+r.reservation_time::time) at time zone 'America/Chicago' as at) arrival
   where r.location_id=p_location_id and r.reservation_date between p_day-1 and p_day+1
    and (arrival.at is null and r.reservation_date=p_day or arrival.at<closes+interval '12 hours' and arrival.at+interval '12 hours'>now())
    and lower(coalesce(r.status,'')) not in ('cancelled','canceled','removed','completed','departed','no_show','no show','seated')
    and to_jsonb(r)->>'deleted_at' is null
    and not exists (select 1 from public.floor_seating_history_v1 h where h.location_id=p_location_id and h.reservation_id=r.id)
   union all
   select jsonb_build_object('id',s.id,'name','Seated party','party',s.party_size,'start',extract(epoch from s.seated_at)/60,
    'tableIds',coalesce((select jsonb_agg(distinct table_id) from public.table_session_tables where table_session_id=s.id),jsonb_build_array(s.table_id)),
    'room','','version',0,'live',true)
   from public.table_sessions s where s.location_id=p_location_id and s.closed_at is null
  ) rows)
 );
end $$;
revoke all on function public.walkin_wait_snapshot(uuid,date) from public,anon,authenticated;
grant execute on function public.walkin_wait_snapshot(uuid,date) to authenticated;
notify pgrst,'reload schema';
commit;

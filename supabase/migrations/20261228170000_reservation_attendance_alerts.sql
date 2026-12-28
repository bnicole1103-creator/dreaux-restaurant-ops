begin;
create or replace function staff_ops_private.reservation_attendance_alert()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 starts timestamptz := (new.reservation_date+new.reservation_time) at time zone 'America/Chicago';
 baseline integer;
 actual integer;
 reason text;
 event_id text;
 person record;
begin
 if starts is null or new.location_id is null then return new; end if;
 if new.status='no_show' and old.status is distinct from new.status then
  reason:='No-show';
  actual:=0;
 elsif clock_timestamp()>=starts and
   (new.party_size is distinct from old.party_size or new.arrived_guests is distinct from old.arrived_guests)
   and coalesce(new.status,'') not in ('cancelled','canceled','removed','no_show') then
  reason:='Headcount changed';
  actual:=case when new.arrived_guests is distinct from old.arrived_guests then new.arrived_guests else new.party_size end;
 else return new;
 end if;
 select party_size into baseline from reservation_consent_private.reservation_headcounts
 where reservation_id=new.id and recorded_at<=starts-interval '24 hours'
 order by recorded_at desc,id desc limit 1;
 if baseline is null and new.created_at>=starts-interval '24 hours' then
  select party_size into baseline from reservation_consent_private.reservation_headcounts
  where reservation_id=new.id and captured_at_creation order by recorded_at,id limit 1;
 end if;
 if greatest(coalesce(baseline,0),coalesce(old.party_size,0))<=5 or actual is null then return new; end if;
 event_id:=new.id::text||':'||extract(epoch from starts)::text||':'||reason||':'||
  coalesce(old.party_size::text,'')||':'||coalesce(old.arrived_guests::text,'')||':'||actual::text;
 for person in select distinct m.user_id from public.location_memberships m
 left join public.closeout_permissions c on c.location_id=m.location_id and c.user_id=m.user_id
 where m.location_id=new.location_id and m.status='active'
 and (m.role in ('owner','general_manager','manager','assistant_manager') or c.access_level in ('owner','general_manager','manager'))
 and push_private.member(new.location_id,m.user_id)
 loop
  insert into public.operations_alerts(location_id,user_id,source,source_id,summary)
  values(new.location_id,person.user_id,'Reservation attendance',event_id,jsonb_build_object(
   'name',new.guest_name,'type',reason,'guests',coalesce(baseline,old.party_size),'date',new.reservation_date,
   'notes',format('Recorded headcount: %s. Review the reservation and card-on-file fee eligibility. No fee was charged.',actual)))
  on conflict do nothing;
  if found then
   insert into public.push_queue(device_id,location_id,category,event_key,payload)
   select d.id,new.location_id,'inquiries','inquiry:Reservation attendance:'||event_id,
    jsonb_build_object('title','Reservation attendance needs review','body',reason||' · Open JusTini’s to review.',
     'url','/settings?view=alerts','tag','inquiry:Reservation attendance:'||event_id)
   from public.push_devices d where d.user_id=person.user_id
    and exists(select 1 from public.push_preferences_config p where p.location_id=new.location_id and p.user_id=d.user_id)
   on conflict(device_id,event_key) do nothing;
  end if;
 end loop;
 return new;
end;
$$;
revoke all on function staff_ops_private.reservation_attendance_alert() from public,anon,authenticated;
drop trigger if exists reservation_attendance_alert on public.reservations;
create trigger reservation_attendance_alert after update of status,party_size,arrived_guests on public.reservations
 for each row execute function staff_ops_private.reservation_attendance_alert();
commit;

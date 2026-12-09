begin;

create or replace function public.reservation_block_save(p_location_id uuid,p_id uuid,p_version integer,p_values jsonb,p_remove boolean default false) returns uuid language plpgsql security definer set search_path='' as $$
declare prior capacity_private.blocks;rid uuid:=coalesce(p_id,gen_random_uuid());a timestamptz;z timestamptz;ids uuid[];scope_name text;room uuid;section uuid; conflicts jsonb; reviewed text;begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true or public.mod_is_manager(p_location_id) is not true or public.app_access_allowed(p_location_id,'floor','reservations') is not true then raise exception 'Management reservation access required.' using errcode='42501';end if;
 lock table public.reservations,public.table_sessions,public.table_session_tables,public.floor_tables,public.rooms,capacity_private.days,capacity_private.blocks in share row exclusive mode;
 if to_regclass('capacity_private.weekdays') is not null then execute 'lock table capacity_private.weekdays in share row exclusive mode';end if;
 select * into prior from capacity_private.blocks where id=rid and location_id=p_location_id and removed_at is null for update;
 if p_id is not null and (prior.id is null or prior.version is distinct from p_version) then raise exception 'Block changed. Refresh before editing.' using errcode='40001';end if;
 if p_remove then
 if prior.id is null then raise exception 'Block unavailable.';end if;
 update capacity_private.blocks set removed_at=clock_timestamp(),updated_at=clock_timestamp(),updated_by=auth.uid(),version=version+1 where id=rid;
 else
 a:=(p_values->>'starts_at')::timestamptz;z:=(p_values->>'ends_at')::timestamptz;scope_name:=p_values->>'scope';room:=nullif(p_values->>'room_id','')::uuid;section:=nullif(p_values->>'section_id','')::uuid;
 if a is null or z is null or z<=a or z>a+interval '366 days' or scope_name is null or scope_name not in ('day','table','section','room') or length(btrim(coalesce(p_values->>'reason',''))) not between 1 and 500 then raise exception 'Choose a scope, valid start/end dates and times, and a reason.';end if;
 if scope_name='room' then
 if not exists(select 1 from public.rooms where id=room and location_id=p_location_id) then raise exception 'Room unavailable.';end if;
 select array_agg(id order by id) into ids from public.floor_tables where location_id=p_location_id and room_id=room;
 elsif scope_name='section' then select table_ids into ids from public.floor_section_plans where id=section and location_id=p_location_id and cancelled_at is null;if not found then raise exception 'Section unavailable.';end if;
 elsif scope_name='table' then select array_agg(distinct value::uuid order by value::uuid) into ids from jsonb_array_elements_text(p_values->'table_ids');
 else select array_agg(id order by id) into ids from public.floor_tables where location_id=p_location_id;end if;
 if scope_name<>'day' and coalesce(cardinality(ids),0)=0 then raise exception 'Choose at least one table.';end if;
 if exists(select 1 from unnest(ids) x where not exists(select 1 from public.floor_tables t where t.id=x and t.location_id=p_location_id)) then raise exception 'Table unavailable.';end if;
 -- Review the same bookings that will be present when the block is written.
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',r.id,'name',r.guest_name,'date',r.reservation_date,'time',r.reservation_time,
   'party',r.party_size,'version',to_jsonb(r)->'edit_version'
 ) order by r.reservation_date,r.reservation_time,r.id),'[]'::jsonb)
 into conflicts
 from public.reservations r
 cross join lateral (select (r.reservation_date+r.reservation_time::time) at time zone 'America/Chicago' as arrival) t
 left join capacity_private.lengths l on l.reservation_id=r.id
 where r.location_id=p_location_id
   and lower(coalesce(r.status,'')) not in ('cancelled','canceled','removed','completed','departed','no_show','expired')
   and to_jsonb(r)->>'deleted_at' is null
   and t.arrival<z
   and a<t.arrival+make_interval(mins=>coalesce(l.minutes,
     (capacity_private.block_config(r.location_id,r.reservation_date)->>'duration')::integer,90)
     +coalesce((capacity_private.block_config(r.location_id,r.reservation_date)->>'buffer')::integer,15))
   and (scope_name='day' or ids&&array_cat(coalesce(r.table_ids,'{}'),array[r.table_id]));

 if jsonb_array_length(conflicts)>0 then
   reviewed:=md5(jsonb_build_array(p_location_id,p_id,p_version,
     p_values-'confirmed_overlap',to_jsonb(ids),conflicts)::text);
   if p_values->>'confirmed_overlap' is distinct from reviewed then
     raise exception 'Review overlapping reservations before saving this block.'
       using errcode='PBR01', detail=jsonb_build_object('token',reviewed,'count',jsonb_array_length(conflicts),
         'bookings',(select jsonb_agg(value-'version') from (
           select value from jsonb_array_elements(conflicts) limit 50
         ) limited))::text;
   end if;
 end if;
 if a<=now() and now()<z and exists(select 1 from public.table_sessions s join public.shifts sh on sh.id=s.shift_id where sh.location_id=p_location_id and s.closed_at is null and (scope_name='day' or s.table_id=any(ids) or exists(select 1 from public.table_session_tables st where st.table_session_id=s.id and st.table_id=any(ids)))) then raise exception 'Guests are currently seated in this block. Clear those parties or choose a later start.';end if;
 insert into capacity_private.blocks(id,location_id,scope,room_id,section_id,table_ids,starts_at,ends_at,reason,created_by,updated_by) values(rid,p_location_id,scope_name,room,section,coalesce(ids,'{}'),a,z,btrim(p_values->>'reason'),auth.uid(),auth.uid()) on conflict(id) do update set scope=excluded.scope,room_id=excluded.room_id,section_id=excluded.section_id,table_ids=excluded.table_ids,starts_at=excluded.starts_at,ends_at=excluded.ends_at,reason=excluded.reason,version=blocks.version+1,updated_by=auth.uid(),updated_at=clock_timestamp();
 end if;
 insert into capacity_private.audit(location_id,day,actor,action,details) values(p_location_id,coalesce((a at time zone 'America/Chicago')::date,(prior.starts_at at time zone 'America/Chicago')::date),auth.uid(),case when p_remove then 'block_removed' when p_id is null then 'block_added' else 'block_edited' end,jsonb_build_object('confirmed_booking_ids',coalesce((select jsonb_agg(value->'id') from jsonb_array_elements(conflicts)),'[]'::jsonb),'before',to_jsonb(prior),'after',(select to_jsonb(x) from capacity_private.blocks x where id=rid)));
 return rid;
end$$;

create or replace function capacity_private.guard_blocked_use() returns trigger language plpgsql security definer set search_path='' as $$
declare l uuid;a timestamptz;z timestamptz;ids uuid[];b jsonb;duration integer;begin
 if tg_table_name='reservations' then
 if lower(coalesce(new.status,'')) in ('cancelled','canceled','removed','completed','departed','no_show') then return new;end if;
 -- Status-only updates, such as guest confirmation, can proceed for a held booking.
 if tg_op='UPDATE' then
   if lower(coalesce(old.status,'')) not in ('cancelled','canceled','removed','completed','departed','no_show','expired')
      and (new.location_id,new.reservation_date,new.reservation_time,new.table_ids,new.table_id,new.party_size)
          is not distinct from (old.location_id,old.reservation_date,old.reservation_time,old.table_ids,old.table_id,old.party_size)
   then return new; end if;
 end if;
 l:=new.location_id;ids:=array_cat(coalesce(new.table_ids,'{}'),array[new.table_id]);
 if new.reservation_time is null then return new;end if;
 a:=(new.reservation_date+new.reservation_time::time) at time zone 'America/Chicago';
 select coalesce((select minutes from capacity_private.lengths where reservation_id=new.id),case when nullif(current_setting('capacity.booking_request',true),'')=to_jsonb(new)->>'external_reservation_id' then nullif(current_setting('capacity.booking_duration',true),'')::integer end,(capacity_private.block_config(l,new.reservation_date)->>'duration')::integer,90) into duration;
 z:=a+make_interval(mins=>duration+coalesce((capacity_private.block_config(l,new.reservation_date)->>'buffer')::integer,15));
 elsif tg_table_name='table_sessions' then
 if new.closed_at is not null then return new;end if;
 select location_id into l from public.shifts where id=new.shift_id;a:=greatest(now(),new.seated_at);z:=a+make_interval(mins=>coalesce((capacity_private.block_config(l,(a at time zone 'America/Chicago')::date)->>'duration')::integer,90)+coalesce((capacity_private.block_config(l,(a at time zone 'America/Chicago')::date)->>'buffer')::integer,15));ids:=array[new.table_id];
 else
 select sh.location_id into l from public.table_sessions s join public.shifts sh on sh.id=s.shift_id where s.id=new.table_session_id and s.closed_at is null;
 if l is null then return new;end if;a:=now();z:=a+make_interval(mins=>coalesce((capacity_private.block_config(l,(a at time zone 'America/Chicago')::date)->>'duration')::integer,90)+coalesce((capacity_private.block_config(l,(a at time zone 'America/Chicago')::date)->>'buffer')::integer,15));ids:=array[new.table_id];end if;
 perform 1 from capacity_private.blocks where location_id=l for share;
 for b in select value from jsonb_array_elements(capacity_private.block_rows(l,a,z)) loop
 if b->>'scope'='day' or exists(select 1 from unnest(ids) t where b->'tableIds' ? t::text) then raise exception 'This time or table is blocked: %',b->>'reason';end if;
 end loop;return new;
end$$;

notify pgrst,'reload schema';
commit;

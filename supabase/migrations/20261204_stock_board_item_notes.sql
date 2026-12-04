begin;

create index if not exists stock_board_events_item_notes
 on public.stock_board_events(location_id,item_id,created_at desc,id desc)
 where btrim(note)<>'';

create or replace function public.stock_board_load_with_notes(p_location_id uuid,p_date date default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 board jsonb;
 items jsonb;
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true then
  raise exception 'Active employee access required.' using errcode='42501';
 end if;

 board:=public.stock_board_load(p_location_id,p_date);
 select coalesce(jsonb_agg(item.value||jsonb_build_object('notes',notes.rows) order by item.ordinality),'[]'::jsonb)
 into items
 from jsonb_array_elements(coalesce(board->'items','[]'::jsonb)) with ordinality as item(value,ordinality)
 cross join lateral (
  select coalesce(jsonb_agg(jsonb_build_object(
   'id',e.id,'note',e.note,'actor_name',e.actor_name,'created_at',e.created_at
  ) order by e.created_at desc,e.id desc),'[]'::jsonb) rows
  from public.stock_board_events e
  where e.location_id=p_location_id and e.item_id=(item.value->>'id')::uuid
   and btrim(e.note)<>''
   and (p_date is null or ((e.created_at at time zone 'America/Chicago')-interval '4 hours')::date=p_date)
 ) notes;

 return jsonb_set(board,'{items}',items);
end;
$$;

revoke all on function public.stock_board_load_with_notes(uuid,date) from public,anon,authenticated;
grant execute on function public.stock_board_load_with_notes(uuid,date) to authenticated;
notify pgrst,'reload schema';
commit;

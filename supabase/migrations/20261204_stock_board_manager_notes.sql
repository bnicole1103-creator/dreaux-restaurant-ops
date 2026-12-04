begin;

create schema if not exists board_private;
revoke all on schema board_private from public,anon,authenticated;

do $$
begin
 if to_regprocedure('board_private.stock_board_load_before_note_access(uuid,date)') is null then
  alter function public.stock_board_load(uuid,date) rename to stock_board_load_before_note_access;
  alter function public.stock_board_load_before_note_access(uuid,date) set schema board_private;
 end if;
 if to_regprocedure('board_private.stock_board_notes_before_note_access(uuid,date)') is null then
  alter function public.stock_board_load_with_notes(uuid,date) rename to stock_board_notes_before_note_access;
  alter function public.stock_board_notes_before_note_access(uuid,date) set schema board_private;
 end if;
end;
$$;

revoke all on function board_private.stock_board_load_before_note_access(uuid,date),
 board_private.stock_board_notes_before_note_access(uuid,date) from public,anon,authenticated;

create or replace function public.stock_board_load(p_location_id uuid,p_date date default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare board jsonb;
begin
 board:=board_private.stock_board_load_before_note_access(p_location_id,p_date);
 if public.mod_is_manager(p_location_id) is true then return board; end if;
 return jsonb_set(board,'{events}',coalesce((
  select jsonb_agg(event.value-'note' order by event.ordinality)
  from jsonb_array_elements(coalesce(board->'events','[]'::jsonb))
   with ordinality as event(value,ordinality)
 ),'[]'::jsonb));
end;
$$;

create or replace function public.stock_board_load_with_notes(p_location_id uuid,p_date date default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if public.mod_is_manager(p_location_id) is true then
  return board_private.stock_board_notes_before_note_access(p_location_id,p_date);
 end if;
 return public.stock_board_load(p_location_id,p_date);
end;
$$;

revoke all on function public.stock_board_load(uuid,date),
 public.stock_board_load_with_notes(uuid,date) from public,anon,authenticated;
grant execute on function public.stock_board_load(uuid,date),
 public.stock_board_load_with_notes(uuid,date) to authenticated;
notify pgrst,'reload schema';
commit;

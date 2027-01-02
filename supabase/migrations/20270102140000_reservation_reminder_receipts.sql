begin;
create table public.reservation_link_reminder_receipts (
  link_id uuid primary key,
  sent_at timestamptz not null
);
alter table public.reservation_link_reminder_receipts enable row level security;
revoke all on public.reservation_link_reminder_receipts from public, anon, authenticated;

create function public.reservation_staff_reminder_mark_sent(p_location uuid,p_id uuid,p_link uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare marked_at timestamptz:=clock_timestamp();
begin
  if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
  -- Reuse the current-link validation and staff authorization before recording the reminder.
  perform public.reservation_staff_current_link_mark_sent(p_location,p_id,p_link);
  insert into public.reservation_link_reminder_receipts(link_id,sent_at)
  values(p_link,marked_at)
  on conflict(link_id) do update set sent_at=greatest(reservation_link_reminder_receipts.sent_at,excluded.sent_at);
  return marked_at;
end;
$$;

create function public.reservation_confirmation_message_summaries(p_location uuid,p_ids uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(s.key,
    case when r.sent_at is null then s.value
         else s.value || jsonb_build_object('reminder_sent_at',r.sent_at) end), '{}'::jsonb)
  from jsonb_each(public.reservation_confirmation_summaries(p_location,p_ids)::jsonb) s
  left join public.reservation_link_reminder_receipts r on r.link_id::text=s.value->>'link_id'
  where auth.uid() is not null
$$;
revoke all on function public.reservation_staff_reminder_mark_sent(uuid,uuid,uuid) from public, anon;
revoke all on function public.reservation_confirmation_message_summaries(uuid,uuid[]) from public, anon;
grant execute on function public.reservation_staff_reminder_mark_sent(uuid,uuid,uuid) to authenticated;
grant execute on function public.reservation_confirmation_message_summaries(uuid,uuid[]) to authenticated;
notify pgrst, 'reload schema';
commit;

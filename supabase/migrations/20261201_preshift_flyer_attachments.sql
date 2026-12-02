begin;

update storage.buckets
set allowed_mime_types=array_append(allowed_mime_types,'application/pdf')
where id='preshift-media' and not ('application/pdf'=any(allowed_mime_types));

-- Keep the existing post publication, font, and attachment ownership rules.
do $migration$
declare
 target regprocedure:=to_regprocedure('public.preshift_post_save_full(uuid,uuid,integer,text,text,date,boolean,jsonb,jsonb)');
 definition text;
 old_kind constant text:=$old$m->>'kind' not in ('image','video')$old$;
 old_match constant text:=$old$case when m->>'kind'='image' then metadata->>'mimetype' like 'image/%' else metadata->>'mimetype' like 'video/%' end$old$;
begin
 if target is null then raise exception 'Install the existing pre-shift composer first.'; end if;
 definition:=pg_get_functiondef(target);
 if strpos(definition,$new$m->>'kind' not in ('image','video','pdf')$new$)>0 then return; end if;
 if strpos(definition,old_kind)=0 or strpos(definition,old_match)=0 then
  raise exception 'Pre-shift attachment validation has changed. Review it before applying PDF support.';
 end if;
 definition:=replace(definition,old_kind,$new$m->>'kind' not in ('image','video','pdf')$new$);
 definition:=replace(definition,old_match,$new$case m->>'kind'
  when 'image' then metadata->>'mimetype' like 'image/%'
  when 'video' then metadata->>'mimetype' like 'video/%'
  when 'pdf' then metadata->>'mimetype'='application/pdf'
 end$new$);
 definition:=replace(definition,'Use up to 6 photos or videos.','Use up to 6 attachments.');
 execute definition;
end;
$migration$;

create or replace function public.preshift_attachment_read_claim(p_location_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.closeout_is_member(p_location_id) is not true
  or public.mod_is_manager(p_location_id) is not true then
  raise exception 'Manager access required.' using errcode='42501';
 end if;
 perform public.app_access_assert(p_location_id,'posts','builder');
 insert into public.training_guide_generation_limits(location_id,user_id,last_at)
 values(p_location_id,auth.uid(),now())
 on conflict(location_id,user_id) do update set last_at=excluded.last_at
 where public.training_guide_generation_limits.last_at<=now()-interval '30 seconds';
 if not found then raise exception 'Wait 30 seconds before reading another document.'; end if;
 return true;
end;
$$;

revoke all on function public.preshift_attachment_read_claim(uuid) from public,anon,authenticated;
grant execute on function public.preshift_attachment_read_claim(uuid) to authenticated;
notify pgrst,'reload schema';

commit;

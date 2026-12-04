begin;

create or replace function sales_month_private.target_pool(shift jsonb, overrides jsonb, role_groups jsonb)
returns text language sql immutable set search_path='' as $$
 select coalesce(overrides->(shift->>'id')->>'group',role_groups->>lower(btrim(shift->>'role')),
  case when shift->>'role' ~* '\mbartender\M' then 'bar'
       when shift->>'role' ~* '\mserver\M' then 'floor'
       else 'exclude' end);
$$;
revoke all on function sales_month_private.target_pool(jsonb,jsonb,jsonb) from public,anon,authenticated;

-- Keep the installed lock, hours, validation and rounding logic. Replace the
-- older position-only grouping in both the scheduled and closeout allocators.
do $patch$
declare
 signature text;
 original text;
 updated text;
 position_rule constant text := $rx$case\s+when\s+s->>'role'\s*~\*\s*'bartender'\s+then\s+'bar'\s+else\s+'floor'\s+end$rx$;
 bar_test constant text := $rx$s->>'role'\s*~\*\s*'bartender'$rx$;
 floor_test constant text := $rx$s->>'role'\s*!~\*\s*'bartender'$rx$;
 group_call constant text := 'sales_month_private.target_pool(s,overrides,settings.role_groups)';
begin
 foreach signature in array array[
  'sales_month_private.targets_before_dining(uuid,date)',
  'closeout_fix_private.targets_before_personal(uuid,date)'
 ] loop
  original:=pg_get_functiondef(signature::regprocedure);
  if position('-- saved-target-pools-v2' in original)>0 then continue; end if;
  if (select count(*) from regexp_matches(original,position_rule,'gi'))<>2 then
   raise exception 'Unexpected target grouping in %. No allocator changes applied.',signature;
  end if;
  updated:=regexp_replace(original,position_rule,group_call,'gi');
  if (select count(*) from regexp_matches(updated,bar_test,'g'))<>1
   or (select count(*) from regexp_matches(updated,floor_test,'g'))<>1 then
   raise exception 'Unexpected sales-pool fallback in %. No allocator changes applied.',signature;
  end if;
  updated:=regexp_replace(updated,bar_test,group_call||' = ''bar''','g');
  updated:=regexp_replace(updated,floor_test,group_call||' = ''floor''','g');
  updated:=replace(updated,'-- position-targets-v1','-- saved-target-pools-v2');
  if updated=original or position('-- saved-target-pools-v2' in updated)=0 then
   raise exception 'Unexpected target allocator version in %. No allocator changes applied.',signature;
  end if;
  execute updated;
 end loop;
end $patch$;

commit;

begin;

-- Extend only the font checks in the installed writer. Preserve any existing
-- presentation, publication, media and authorization logic.
do $$
declare
  definition text;
  updated text;
  font_list text := $fonts$'system','serif','rounded','mono','script','editorial','condensed','friendly','modern','allura','greatvibes','parisienne','sacramento','dancing','dejavusans','dejavuserif','dejavumono','dejavucondensed','dejavuserifcondensed','dejavulight','bookman','didot','garamond','humanist','typewriter','marquee','palatino','signpainter','casual'$fonts$;
  title_check text := $pattern$title_font[[:space:]]+not[[:space:]]+in[[:space:]]*\([^)]*\)$pattern$;
  body_check text := $pattern$text_font[[:space:]]+not[[:space:]]+in[[:space:]]*\([^)]*\)$pattern$;
begin
  definition := pg_get_functiondef('public.preshift_post_save_full(uuid,uuid,integer,text,text,date,boolean,jsonb,jsonb)'::regprocedure);
  if definition !~* title_check or definition !~* body_check then
    raise exception 'The installed post font checks differ from the expected writer. No changes were applied.';
  end if;
  updated := regexp_replace(definition,title_check,'title_font not in ('||font_list||')','i');
  updated := regexp_replace(updated,body_check,'text_font not in ('||font_list||')','i');
  if updated is distinct from definition then execute updated; end if;
end $$;

notify pgrst,'reload schema';
commit;

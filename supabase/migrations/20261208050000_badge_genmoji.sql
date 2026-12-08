begin;

create or replace function public.quest_badge_design_valid(p jsonb)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(p)='object'
  and (p-array['icon','color','shape','title','genmoji'])='{}'::jsonb
  and (not (p ? 'genmoji') or (
   jsonb_typeof(p->'genmoji')='string'
   and length(p->>'genmoji')<=65536
   and p->>'genmoji' ~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$'
  ))
  and p->>'icon' in ('trophy','crown','fleur','medal','star','flame','cheers','snow','martini','cocktail','whiskey','wine','dish','tray','plate','chef','book','clipboard','target','hands','note',
   'lemon','ice','espresso','shrimp','taco','cake','bouquet','lightning','rocket','diamond',
   'jazz','parade','confetti','pumpkin','gift')
  and p->>'color' in ('gold','berry','emerald','midnight','lavender','cranberry')
  and p->>'shape' in ('medallion','shield','stamp')
  and jsonb_typeof(p->'title')='string'
  and char_length(btrim(p->>'title')) between 1 and 40
  and p->>'title' !~ '[[:cntrl:]]',false);
$$;
revoke all on function public.quest_badge_design_valid(jsonb) from public,anon,authenticated;

commit;

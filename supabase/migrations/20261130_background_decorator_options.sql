begin;

-- Extend the existing validators in place so existing table constraints keep
-- their function references and the wallpaper checks still validate every field.
create or replace function public.app_decals_valid(p jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
begin
 if p->>'decal' in ('coupe','shaker','whiskey','disco-ball','headphones','vinyl','lipstick','heels','handbag','bowtie','golf','basketball-line','dumbbell','oyster','crawfish','monstera','shell','maple','ornament','sparkle-line',
  'sticker-trumpet','sticker-saxophone','sticker-parade','sticker-coffee','sticker-croissant','sticker-cherries',
  'sticker-shrimp','sticker-cloche','sticker-mirrorball','sticker-microphone','sticker-gem','sticker-crescent',
  'sticker-trophy','sticker-ribbon-medal','sticker-fire','sticker-handshake',
  'sticker-gingerbread','sticker-santa','sticker-reindeer','sticker-sleigh','sticker-scarf','sticker-skates',
  'sticker-candlelight','sticker-menorah','sticker-fireworks','sticker-midnight') then
  return public.app_decals_before_backgrounds(jsonb_set(p,'{decal}','"none"'::jsonb));
 end if;
 return public.app_decals_before_backgrounds(p);
end $$;

create or replace function public.chat_before_backgrounds(p_style jsonb) returns boolean language sql immutable set search_path='' as $$
 select case when jsonb_typeof(p_style)='object' then coalesce(true
 and (select count(*) from jsonb_object_keys(p_style - array['profile_color','profile_pattern','chat_pattern']))=5
 and p_style->>'name_font' in ('system','serif','rounded','mono','script','editorial','condensed','friendly','modern','allura','greatvibes','parisienne','sacramento','dancing',
  'dejavusans','dejavuserif','dejavumono','dejavucondensed','dejavuserifcondensed','dejavulight',
  'bookman','didot','garamond','humanist','typewriter')
 and p_style->>'message_font' in ('system','serif','rounded','mono','script','editorial','condensed','friendly','modern','allura','greatvibes','parisienne','sacramento','dancing',
  'dejavusans','dejavuserif','dejavumono','dejavucondensed','dejavuserifcondensed','dejavulight',
  'bookman','didot','garamond','humanist','typewriter')
 and p_style->>'name_color' in ('espresso','berry','plum','navy','teal','rust','forest','black','cocoa','burgundy','orchid','indigo','jade','copper','slate','olive')
 and p_style->>'message_color' in ('espresso','berry','plum','navy','teal','rust','forest','black','cocoa','burgundy','orchid','indigo','jade','copper','slate','olive')
 and p_style->>'bubble_color' in ('cream','rose','lavender','sky','mint','gold','linen','peach','blush','lilac','periwinkle','ice','sage','silver')
 and (not (p_style ? 'profile_color') or p_style->>'profile_color' in ('cream','rose','lavender','sky','mint','gold','linen','peach','blush','lilac','periwinkle','ice','sage','silver'))
 and (not (p_style ? 'profile_pattern') or p_style->>'profile_pattern' in ('plain','dots','stripes','glow','confetti'))
 and (not (p_style ? 'chat_pattern') or p_style->>'chat_pattern' in ('plain','dots','stripes','glow','confetti')),false) else false end;
$$;

notify pgrst,'reload schema';
commit;

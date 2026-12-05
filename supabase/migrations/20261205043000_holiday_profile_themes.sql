begin;

create or replace function public.personal_before_backgrounds(p jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare s jsonb;begin
 if jsonb_typeof(p) is distinct from 'object' then return false;end if;
 if (select count(*) from jsonb_object_keys(p))<>4
 or coalesce(p->>'theme' not in ('vanilla','rose','garden','sky','mardi','autumn','evergreen','cranberry','frost','midnight','cupid','haunted'),true)
 or coalesce(p->>'pattern' not in ('plain','dots','stripes','glow','confetti'),true)
 or coalesce(p->>'decal' not in ('none','sparkles','botanical','ribbon','film','holly','snowfall','countdown','cupid','beads','spooky','spring'),true)
 or jsonb_typeof(p->'stickers') is distinct from 'array' then return false;end if;
 if jsonb_array_length(p->'stickers')>6 then return false;end if;
 for s in select jsonb_array_elements(p->'stickers') loop
  if jsonb_typeof(s) is distinct from 'object' then return false;end if;
  if (select count(*) from jsonb_object_keys(s))<>4
  or coalesce(s->>'id' not in ('pumpkin','ghost','bat','web','candy','maple','leaves','sunflower','pie','tree','snow','snowman','gift','bow','heart','rose','kiss','hearts','mask','crown','fleur','confetti','flower','tulip','butterfly','rainbow','sun','lemon','palm','watermelon','sparkle','cocktail','cheers','star','music','party',
   'trumpet','saxophone','parade','coffee','croissant','cherries','shrimp','cloche','mirrorball','microphone','gem','crescent',
   'trophy','ribbon-medal','fire','handshake','gingerbread','santa','reindeer','sleigh','scarf','skates',
   'candlelight','menorah','fireworks','midnight',
   'holly','bell','stocking','mistletoe','mittens','polar-bear','sparkler','gold-stars','love-letter','heart-arrow','carnival-beads','king-cake','spring-egg','spring-bunny','turkey','cauldron'),true)
  or coalesce(s->>'spot' not in ('left','center','right'),true)
  or jsonb_typeof(s->'size') is distinct from 'number'
  or jsonb_typeof(s->'rotation') is distinct from 'number' then return false;end if;
  if (s->>'size')::numeric not between 24 and 64 or (s->>'rotation')::numeric not between -25 and 25 then return false;end if;
 end loop;
 return true;
end;$$;

create or replace function public.app_decals_valid(p jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
begin
 if p->>'decal' in ('coupe','shaker','whiskey','disco-ball','headphones','vinyl','lipstick','heels','handbag','bowtie','golf','basketball-line','dumbbell','oyster','crawfish','monstera','shell','maple','ornament','sparkle-line',
  'sticker-trumpet','sticker-saxophone','sticker-parade','sticker-coffee','sticker-croissant','sticker-cherries',
  'sticker-shrimp','sticker-cloche','sticker-mirrorball','sticker-microphone','sticker-gem','sticker-crescent',
  'sticker-trophy','sticker-ribbon-medal','sticker-fire','sticker-handshake',
  'sticker-gingerbread','sticker-santa','sticker-reindeer','sticker-sleigh','sticker-scarf','sticker-skates',
  'sticker-candlelight','sticker-menorah','sticker-fireworks','sticker-midnight',
  'sticker-holly','sticker-bell','sticker-stocking','sticker-mistletoe','sticker-mittens','sticker-polar-bear','sticker-sparkler','sticker-gold-stars','sticker-love-letter','sticker-heart-arrow','sticker-carnival-beads','sticker-king-cake','sticker-spring-egg','sticker-spring-bunny','sticker-turkey','sticker-cauldron') then
  return public.app_decals_before_backgrounds(jsonb_set(p,'{decal}','"none"'::jsonb));
 end if;
 return public.app_decals_before_backgrounds(p);
end $$;

notify pgrst,'reload schema';
commit;

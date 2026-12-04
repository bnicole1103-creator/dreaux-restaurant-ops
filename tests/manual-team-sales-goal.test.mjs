import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {buildSync} from 'esbuild'
import {PGlite} from '@electric-sql/pglite'

const db=new PGlite()
const loc='11111111-1111-1111-1111-111111111111', day='2026-12-04'
try{
 await db.exec(`
 create role anon; create role authenticated;
 create schema auth; create schema sales_month_private; create schema closeout_fix_private; create schema shift_context_private;
 create function auth.uid() returns uuid language sql as $$ select '${loc}'::uuid $$;
 create table public.locations(id uuid primary key);
 insert into public.locations values ('${loc}');
 create table public.closeout_target_days(location_id uuid,target_date date);
 create function public.closeout_is_member(uuid) returns boolean language sql as $$select true$$;
 create function public.mod_is_manager(uuid) returns boolean language sql as $$select true$$;
 create function public.app_access_allowed(uuid,text,text) returns boolean language sql as $$select true$$;
 create function public.sales_target_inputs(uuid,date) returns jsonb language sql as $$select '{"settings":{}}'::jsonb$$;
 create function public.crew_badge_wall(uuid,date) returns boolean language sql as $$
 select '🏆 I cleared my Shift Quest!' = any(string_to_array(replace(m.body,chr(13),''),chr(10)))
 from (values ('🏆 I cleared my Shift Challenge!')) m(body) $$;
 `)
 for(const fn of ['sales_month_private.targets_before_dining','closeout_fix_private.targets_before_personal'])await db.exec(`
 create function ${fn}(p_location uuid,p_date date) returns jsonb language plpgsql as $$
 declare total numeric; team_cents bigint; settings record;
 begin
 select 0 as growth_percent into settings;
 if total is null then return '{"ready":false,"reason":"No history"}'::jsonb;end if;
 team_cents:=round(total/6*(1+settings.growth_percent/100)*100);
 return jsonb_build_object('ready',true,'team_target',team_cents/100.0);
 end $$;`)
 await db.exec(`create function shift_context_private.target_day(uuid,date) returns jsonb language sql as $$select closeout_fix_private.targets_before_personal($1,$2)$$;`)
 const migration=readFileSync('supabase/migrations/20261204195000_daily_team_target_and_challenge.sql','utf8')
 await db.exec(migration)
 await db.exec(migration)
 const save='select public.sales_target_team_goal_save($1,$2,$3,$4)'
 await db.query(save,[loc,day,1200,null])
 const stored=await db.query('select public.sales_target_inputs($1,$2) r, shift_context_private.target_day($1,$2) a',[loc,day])
 assert.equal(stored.rows[0].r.team_goal_override,1200)
 assert.equal(stored.rows[0].a.team_target,1200)
 await assert.rejects(db.query(save,[loc,day,1500,null]),/another device/)
 await db.query(save,[loc,day,null,1200])
 assert.equal((await db.query('select public.sales_target_inputs($1,$2) r',[loc,day])).rows[0].r.team_goal_override,null)
 await db.query('insert into public.closeout_target_days values($1,$2)',[loc,day])
 await assert.rejects(db.query(save,[loc,day,1000,null]),/locked/)
 assert.equal((await db.query('select public.crew_badge_wall($1,$2) r',[loc,day])).rows[0].r,true)
}finally{await db.close()}

const {outputFiles}=buildSync({entryPoints:['src/lib/salesTargets.ts'],bundle:true,write:false,format:'esm',platform:'node'})
const {calculateTargets,parseTargetAmount}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'))
const shifts=['A','B','C'].map(name=>({id:name,name,employee_key:name,role:'Server',assigned:true,start:day+'T18:00:00Z',end:day+'T23:00:00Z'}))
const inputs={settings:{bar_percent:20,growth_percent:10,role_groups:{}},overrides:{},history:[],dining_day:{open:'12:00',close:'21:00',closed:false},team_goal_override:1500,personal_targets:{'floor:A':900}}
const first=calculateTargets(day,inputs,shifts)
assert.equal(first.ready,true)
assert.deepEqual(first.rows.map(row=>row.target),[900,300,300])
assert.deepEqual(calculateTargets(day,{...inputs,team_goal_override:1900},shifts).rows.map(row=>row.target),[900,500,500])
assert.equal(calculateTargets(day,{...inputs,team_goal_override:500},shifts).ready,false)
assert.equal(parseTargetAmount('1250.75'),1250.75)
assert.equal(parseTargetAmount('1.123'),null)
console.log('Manual team and employee goal redistribution and challenge badge compatibility passed.')

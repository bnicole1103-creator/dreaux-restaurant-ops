import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {PGlite} from '@electric-sql/pglite'

const location='11111111-1111-1111-1111-111111111111'
const day='2026-12-04'
const previous=[{id:'changed',role:'Server'},{id:'same',role:'Bartender'}]
const rows=[{id:'changed',role:'Bartender',name:'First',start_time:'12:00',end_time:'17:00'},{id:'same',role:'Bartender',name:'Second',start_time:'12:00',end_time:'15:00'}]
const previousOverrides={changed:{group:'floor',hours:8},same:{group:'floor',hours:8}}
const migration=readFileSync('supabase/migrations/20261204_roster_target_role_refresh.sql','utf8')
const db=new PGlite()
try{
 await db.exec(`
  create role anon; create role authenticated;
  create schema roster_work_private;
  create table public.crew_schedule_overrides(location_id uuid,business_date date,rows jsonb);
  create table public.sales_target_rosters(location_id uuid,target_date date,rows jsonb);
  create table public.sales_target_day_overrides(location_id uuid,target_date date,overrides jsonb);
  create table seen_overrides(overrides jsonb);
  create function roster_work_private.apply_day_before(p_location uuid,p_day date,p_rows jsonb)
  returns void language sql as $$
   insert into public.seen_overrides select overrides from public.sales_target_day_overrides
   where location_id=p_location and target_date=p_day
  $$;
 `)
 await db.exec(migration)
 await db.exec(migration)
 await db.query('insert into crew_schedule_overrides values ($1,$2,$3)',[location,day,JSON.stringify(previous)])
 await db.query('insert into sales_target_day_overrides values ($1,$2,$3)',[location,day,JSON.stringify(previousOverrides)])
 await db.query('select roster_work_private.apply_day_before($1,$2,$3)',[location,day,JSON.stringify(rows)])
 assert.deepEqual((await db.query('select overrides from seen_overrides')).rows[0].overrides,{same:previousOverrides.same})
 const rights=await db.query("select has_function_privilege('authenticated','roster_work_private.apply_day_before(uuid,date,jsonb)','EXECUTE') allowed")
 assert.equal(rights.rows[0].allowed,false)
}finally{await db.close()}

const {outputFiles}=buildSync({entryPoints:['src/lib/preparedTargetPreview.ts'],bundle:true,write:false,format:'esm',platform:'node'})
const {preparedTargetPreview,normalizeQueuedTargetHours}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'))
const inputs={settings:{role_groups:{},bar_percent:25,growth_percent:0},history:[],overrides:previousOverrides}
const crew={operation:'crew_schedule_save',selected:true,args:{p_day:day,p_rows:rows,p_snapshot:previous}}
const settings={operation:'sales_target_save_weekday_totals',selected:true,args:{p_date:day,p_overrides:previousOverrides,p_role_groups:{}}}
const expected={changed:{group:'bar',hours:5},same:{group:'floor',hours:3}}
assert.deepEqual(preparedTargetPreview(inputs,[],day,[crew]).inputs.overrides,expected)
assert.deepEqual(normalizeQueuedTargetHours([crew,settings],day)[1].args.p_overrides,expected)
console.log('Roster target refresh preserves same-position overrides and recalculates changed positions and hours.')

import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {buildSync} from 'esbuild'
import {PGlite} from '@electric-sql/pglite'

const migration=readFileSync('supabase/migrations/20261204185500_honor_saved_sales_pools.sql','utf8')
const db=new PGlite()
const implementations=[
 ['sales_month_private','targets_before_dining'],
 ['closeout_fix_private','targets_before_personal']
]
try{
 await db.exec('create role anon; create role authenticated; create schema sales_month_private; create schema closeout_fix_private;')
 for(const [schema,fn] of implementations)await db.exec(`
 create function ${schema}.${fn}(uuid,date) returns text language sql as $$
  -- position-targets-v1
  select case when s->>'role' ~* 'bartender' then 'bar' else 'floor' end ||
    case when s->>'role' ~* 'bartender' then 'bar' else 'floor' end ||
    case when s->>'role' ~* 'bartender' then 'bar' when s->>'role' !~* 'bartender' then 'floor' else '-' end
  from (values ('{"id":"1","role":"Manager"}'::jsonb)) v(s),
    (values ('{"1":{"group":"exclude"}}'::jsonb)) o(overrides),
    (values ('{}'::jsonb)) settings(role_groups)
 $$;`)
 await db.exec(migration)
 await db.exec(migration)
 for(const [schema,fn] of implementations){
  const result=await db.query(`select ${schema}.${fn}(null,null) as pool`)
  assert.equal(result.rows[0].pool,'excludeexclude-')
 }
 const groups=await db.query(`
 select
 sales_month_private.target_pool('{"id":"1","role":"Server"}','{"1":{"group":"bar"}}','{}') as explicit_pool,
 sales_month_private.target_pool('{"id":"1","role":"Manager"}','{}','{}') as default_manager,
 sales_month_private.target_pool('{"role":"Host"}','{}','{"host":"floor"}') as configured_role
 `)
 assert.deepEqual(groups.rows,[{explicit_pool:'bar',default_manager:'exclude',configured_role:'floor'}])
}finally{await db.close()}

const {outputFiles}=buildSync({entryPoints:['src/lib/salesTargets.ts'],bundle:true,write:false,format:'esm',platform:'node'})
const {calculateTargets}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'))
const date='2026-12-04'
const shifts=['server','bartender','manager'].map(role=>({
 id:role,role,employee_key:role,name:role,assigned:true,start:date+'T18:00:00Z',end:date+'T23:00:00Z'
}))
const inputs={
 settings:{version:1,role_groups:{},bar_percent:25,growth_percent:0},history:[],
 weekday_totals:[{weekday:5,total:6000,through_date:'2026-12-03'}],
 dining_day:{open:'12:00',close:'21:00',closed:false},
 overrides:{bartender:{group:'exclude'}}
}
const floorOnly=calculateTargets(date,inputs,shifts)
assert.equal(floorOnly.ready,true)
assert.deepEqual(floorOnly.rows.map(row=>[row.key,row.group,row.target]),[['server','floor',1000]])
const both=calculateTargets(date,{...inputs,overrides:{manager:{group:'bar'}}},shifts)
assert.equal(both.ready,true)
assert.deepEqual(both.rows.map(row=>[row.key,row.group,row.target]),[['bartender','bar',125],['manager','bar',125],['server','floor',750]])
console.log('Saved sales pools and exclusions drive both SQL group rules and preview allocations.')

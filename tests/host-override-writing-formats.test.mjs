import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'

const location='00000000-0000-0000-0000-000000000001'
const host='00000000-0000-0000-0000-000000000002'
const manager='00000000-0000-0000-0000-000000000003'
const staff='00000000-0000-0000-0000-000000000004'
const db=new PGlite()
try{
 await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
  GRANT USAGE ON SCHEMA auth TO authenticated;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE TABLE public.locations(id uuid PRIMARY KEY);
  CREATE TABLE public.location_memberships(location_id uuid,user_id uuid,status text,role text);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
  CREATE FUNCTION public.closeout_is_member(uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
   SELECT EXISTS(SELECT 1 FROM public.location_memberships WHERE location_id=$1 AND user_id=auth.uid() AND status='active') $$;
  CREATE FUNCTION public.app_access_allowed(uuid,text,text) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
   SELECT public.closeout_is_member($1) AND current_setting('test.denied',true) IS DISTINCT FROM 'yes' $$;
  CREATE FUNCTION public.mod_is_manager(uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
   SELECT EXISTS(SELECT 1 FROM public.location_memberships WHERE location_id=$1 AND user_id=auth.uid() AND status='active' AND role='manager') $$;
  CREATE FUNCTION public.reservation_overbook_save(p_location_id uuid, request_id uuid, booking jsonb, reason text, source text, inquiry_id text)
  RETURNS boolean LANGUAGE plpgsql AS $$
  BEGIN
   IF public.mod_is_manager(
    p_location_id
   ) IS NOT TRUE THEN RAISE EXCEPTION 'Management reservation access required.'; END IF;
   RETURN true;
  END $$;
  INSERT INTO auth.users VALUES ('${host}'),('${manager}'),('${staff}');
  INSERT INTO public.locations VALUES ('${location}');
  INSERT INTO public.location_memberships VALUES
   ('${location}','${host}','active','host'),('${location}','${manager}','active','manager'),('${location}','${staff}','active','server');
 `)
 const migration=readFileSync('supabase/migrations/20261128_host_override_and_writing_formats.sql','utf8')
 await db.exec(migration)
 await db.exec(migration)
 await db.exec('SET ROLE authenticated')
 const signIn=uid=>db.query("SELECT set_config('test.user',$1,false)",[uid])
 const saveOverride=()=>db.query('SELECT public.reservation_overbook_save($1,NULL,NULL,NULL,NULL,NULL)',[location])
 await signIn(host)
 await saveOverride()
 await db.exec("SET test.denied='yes'")
 await assert.rejects(saveOverride,/Host or management/)
 await db.exec("SET test.denied='no'")
 await signIn(staff)
 await assert.rejects(saveOverride,/Host or management/)
 await signIn(manager)
 await saveOverride()
 const saveFormat=(uid,name)=>db.query('INSERT INTO public.preshift_writing_formats VALUES($1,$2,$3,$4)',[location,uid,name,'Use my own voice'])
 await saveFormat(manager,'Opening')
 await saveFormat(manager,'Closing')
 const listFormats=async()=> (await db.query('SELECT name FROM public.preshift_writing_formats ORDER BY name')).rows
 assert.deepEqual(await listFormats(),[{name:'Closing'},{name:'Opening'}])
 await signIn(host)
 assert.deepEqual(await listFormats(),[])
 await assert.rejects(()=>saveFormat(manager,'Unauthorized'),/row-level security/)
 await db.exec("RESET ROLE")
 await db.query("UPDATE public.location_memberships SET status='inactive' WHERE user_id=$1",[host])
 await db.exec("SET ROLE authenticated")
 await assert.rejects(saveOverride,/Host or management/)
 console.log('Host and management override access and private writing formats passed.')
}finally{await db.close()}

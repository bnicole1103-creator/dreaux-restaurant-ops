import {createClient} from 'npm:@supabase/supabase-js@2.57.4'

const origin = 'https://justinis-nola.vercel.app'
const cors = {
  'Access-Control-Allow-Origin':origin,
  'Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
  'Cache-Control':'no-store',
}
const reply = (value:unknown,status=200) => Response.json(value,{status,headers:cors})
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

Deno.serve(async request => {
  if(request.headers.get('origin')!==origin) return reply({error:'Unavailable'},403)
  if(request.method==='OPTIONS') return new Response(null,{status:204,headers:cors})
  if(request.method!=='POST') return reply({error:'Unavailable'},405)
  const authorization=request.headers.get('authorization')??''
  if(!authorization.startsWith('Bearer ')) return reply({error:'Sign in again.'},401)
  const input=await request.json().catch(()=>null)
  if(!uuid.test(input?.location??'')||!uuid.test(input?.id??'')||!['preview','charge'].includes(input?.action)) {
    return reply({error:'Invalid reservation request.'},400)
  }

  const url=Deno.env.get('SUPABASE_URL')!
  const client=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,{
    global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false},
  })
  const {data:{user}}=await client.auth.getUser(authorization.slice(7))
  if(!user) return reply({error:'Sign in again.'},401)
  const permission=await client.rpc('mod_is_manager',{p_location_id:input.location})
  if(permission.error||permission.data!==true) return reply({error:'Manager access required.'},403)

  const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}})
  const rpc=(action:string,extra:Record<string,unknown>={})=>admin.rpc('reservation_square_live_fee',{
    p_location:input.location,p_reservation:input.id,p_actor:user.id,p_action:action,...extra,
  })
  const accessToken=Deno.env.get('SQUARE_PRODUCTION_ACCESS_TOKEN')?.trim()
  const locationId=Deno.env.get('SQUARE_PRODUCTION_LOCATION_ID')?.trim()
  if(!accessToken||!locationId) return reply({error:'Square is unavailable.'},503)
  if(input.action==='preview'){
    const result=await rpc('preview')
    return result.error?reply({error:'The reservation fee is unavailable.'},404):reply(result.data)
  }
  if(input.confirmCharge!==true) return reply({error:'Confirm the live charge amount first.'},400)
  if(!Number.isInteger(input.arrivals)||!Number.isInteger(input.amount)) return reply({error:'Review arrivals first.'},400)
  const {data:fee,error}=await rpc('claim',{p_arrivals:input.arrivals,p_expected_amount:input.amount})
  if(error) return reply({error:error.code==='P0001'?error.message:'Could not prepare the reservation fee.'},409)
  if(fee.paid||!fee.available) return reply(fee)
  try{
    const response=await fetch('https://connect.squareup.com/v2/payments',{
      method:'POST',headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},
      body:JSON.stringify({source_id:fee.card,customer_id:fee.customer,location_id:locationId,
        idempotency_key:fee.key,reference_id:input.id,amount_money:{amount:fee.amount,currency:'USD'},
        note:'JusTini’s reservation attendance fee'}),
      signal:AbortSignal.timeout(15000),
    })
    const outcome=await response.json()
    if(!response.ok||outcome.payment?.status!=='COMPLETED'||!outcome.payment.id) {
      return reply({error:'Square has not confirmed the reservation fee. Review the Square payment before retrying.'},502)
    }
    const recorded=await rpc('complete',{p_payment_id:outcome.payment.id})
    if(recorded.error) return reply({error:'Square accepted the reservation fee. Retry to sync the receipt without a duplicate.'},502)
    return reply(recorded.data)
  }catch{
    return reply({error:'Square did not return a final result. Retry to check the same reservation payment.'},502)
  }
})

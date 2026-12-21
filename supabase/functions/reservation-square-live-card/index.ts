import {createClient} from 'npm:@supabase/supabase-js@2.57.4'

const appOrigin = 'https://justinis-nola.vercel.app'
const cors = {
  'Access-Control-Allow-Origin': appOrigin,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const reply = (value: unknown, status = 200) => Response.json(value, {status, headers:cors})
const squareOrigin = 'https://connect.squareup.com'

Deno.serve(async request => {
  if(request.headers.get('origin') !== appOrigin) return reply({error:'Unavailable'},403)
  if(request.method === 'OPTIONS') return new Response(null,{status:204,headers:cors})
  if(request.method !== 'POST') return reply({error:'Unavailable'},405)
  const input = await request.json().catch(() => null)
  if(typeof input?.token !== 'string' || !/^[a-f0-9]{64}$/.test(input.token)) {
    return reply({error:'Open a valid reservation confirmation link.'},400)
  }

  const accessToken = Deno.env.get('SQUARE_PRODUCTION_ACCESS_TOKEN')?.trim()
  const applicationId = Deno.env.get('SQUARE_PRODUCTION_APPLICATION_ID')?.trim()
  const locationId = Deno.env.get('SQUARE_PRODUCTION_LOCATION_ID')?.trim()
  if(!accessToken || !applicationId?.startsWith('sq0idp-') || !locationId) return reply({error:'Square is unavailable.'},503)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    {auth:{persistSession:false,autoRefreshToken:false}})
  const {data,error} = await admin.rpc('reservation_square_live_card',{p_token:input.token})
  if(error || !data?.reservation_id) return reply({error:'Use an active future reservation for five or more guests.'},403)
  if(input.action === 'load') return reply({applicationId,locationId,saved:data.saved})
  if(input.action !== 'save' || input.consent !== true || input.policyVersion !== 'attendance-fee-v1' ||
     typeof input.source !== 'string' || !/^cnon:[a-zA-Z0-9_-]{1,200}$/.test(input.source)) {
    return reply({error:'Accept the reservation fee policy and enter a card.'},400)
  }
  if(data.saved) return reply({saved:true})

  const square = async (path:string, body:unknown) => {
    const response = await fetch(squareOrigin+path,{
      method:'POST',headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},
      body:JSON.stringify(body),signal:AbortSignal.timeout(15000),
    })
    const result=await response.json()
    if(!response.ok) throw Error('Square rejected the request.')
    return result
  }
  try {
    const id=data.reservation_id as string
    const {customer}=await square('/v2/customers',{
      idempotency_key:id,reference_id:id,given_name:'JusTini’s Reservation',
    })
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input.source)))
    const sourceKey=Array.from(digest.slice(0,10),byte=>byte.toString(16).padStart(2,'0')).join('')
    const {card}=await square('/v2/cards',{
      idempotency_key:id.slice(0,20)+sourceKey,source_id:input.source,
      card:{customer_id:customer.id,reference_id:id},
    })
    const saved=await admin.rpc('reservation_square_live_card',{
      p_token:input.token,p_card_id:card.id,p_customer_id:customer.id,
    })
    if(saved.error) return reply({error:'The booking could not be verified. Reopen your confirmation link.'},409)
    if(saved.data?.accepted_card!==true) {
      const existing=await admin.rpc('reservation_square_live_card',{p_token:input.token})
      if(existing.error || !existing.data?.saved) return reply({error:'The booking changed. Reopen your confirmation link.'},409)
      if(saved.data?.duplicate_other_card===true) await square('/v2/cards/'+encodeURIComponent(card.id)+'/disable',{})
    }
    return reply({saved:true})
  } catch {
    return reply({error:'Could not save the card. Check your card details and try again.'},502)
  }
})

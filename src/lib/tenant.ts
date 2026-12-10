import {withRequestDeadline} from './requestDeadline'
import { supabase } from './supabase'

export type Organization = {
  id: string
  name: string
  slug: string
  organization_type: string
  status: string
  timezone: string
}

export type Location = {
  id: string
  organization_id: string
  name: string
  location_code: string | null
  city: string | null
  state: string | null
  timezone: string
  is_active: boolean
}

export type TenantData = {
  organization: Organization
  locations: Location[]
}

async function fetchTenantData(userId:string):Promise<TenantData>{
  const signal=AbortSignal.timeout(12000)
  const { data: memberships, error: membershipError } = await supabase
    .from('organization_memberships')
    .select('organization_id')
    .eq('user_id', userId)
    .eq('status', 'active')
    .limit(1)
    .abortSignal(signal)

  if (membershipError) {
    throw membershipError
  }

  const organizationId = memberships?.[0]?.organization_id

  if (!organizationId) {
    throw new Error('This user is not connected to an organization.')
  }

  const [organizationResult,locationsResult]=await Promise.all([
    supabase.from('organizations')
      .select('id, name, slug, organization_type, status, timezone')
      .eq('id',organizationId).abortSignal(signal).single(),
    supabase.from('locations')
      .select('id, organization_id, name, location_code, city, state, timezone, is_active')
      .eq('organization_id',organizationId).eq('is_active',true).order('name').abortSignal(signal),
  ])
  const {data:organization,error:organizationError}=organizationResult
  const {data:locations,error:locationsError}=locationsResult
  if (organizationError) throw organizationError

  if (locationsError) {
    throw locationsError
  }

  return {
    organization,
    locations: locations ?? [],
  }
}

let cached:{user:string;until:number;result:Promise<TenantData>}|undefined
supabase.auth.onAuthStateChange((event,session)=>{
 if(event==='SIGNED_OUT'||event==='USER_UPDATED'||cached&&cached.user!==session?.user.id)cached=undefined
})
export async function loadTenantData():Promise<TenantData>{
 const session=await withRequestDeadline(supabase.auth.getSession(),'Session check took too long. Please retry.');if(session.error)throw session.error
 const user=session.data.session?.user.id;if(!user){cached=undefined;throw Error('No signed-in user was found.')}
 if(!cached||cached.user!==user||cached.until<=Date.now()){
  const entry={user,until:Date.now()+30000,result:fetchTenantData(user)};cached=entry
  entry.result.catch(()=>{if(cached===entry)cached=undefined})
 }
 return structuredClone(await cached.result)
}

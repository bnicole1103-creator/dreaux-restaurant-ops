import {DesignSection} from './DesignSection'
import {PageCanvas} from './PageLayout'
import {PageWord} from './PageDesign'
import {createContext,useCallback,useContext,useEffect,useState,type ReactNode} from 'react'
import {useLocation} from 'react-router-dom'
import {supabase} from '../lib/supabase'
import {loadTenantData} from '../lib/tenant'
import {accessPage,type AccessPage} from '../lib/accessCatalog'
type Rule={page:string;section:string;allowed:boolean};type State={ready:boolean;error:string;rules:Rule[];admin:boolean;manager:boolean}
const Context=createContext<State>({ready:false,error:'',rules:[],admin:false,manager:false})
const RetryContext=createContext(()=>{})
const initialAccess:State={ready:false,error:'',rules:[],admin:false,manager:false}

function retryableAccessError(error:unknown){
 const value=error as {message?:string;code?:string;name?:string}
 const message=String(value?.message??error)
 return !value?.code&&/fetch|network|load failed|timeout|too long|aborted/i.test(message)
   ||value?.name==='TimeoutError'||value?.name==='AbortError'
}

export function AppAccessProvider({children}:{children:ReactNode}){
 const [state,setState]=useState<State>(initialAccess)
 const [revision,setRevision]=useState(0)
 const retry=useCallback(()=>setRevision(value=>value+1),[])
 useEffect(()=>{
  let live=true
  let pending:AbortController|undefined
  let lastStart=0
  async function load(force=false){
   if(!force&&(pending||Date.now()-lastStart<5000))return
   pending?.abort()
   const controller=new AbortController()
   pending=controller
   lastStart=Date.now()
   const timeout=AbortSignal.timeout(12000)
   try{
    const tenant=await loadTenantData()
    if(!live||controller.signal.aborted)return
    const location=tenant.locations[0]?.id
    if(!location)throw Error('No active location.')
    const result=await supabase.rpc('app_access_load',{p_location_id:location})
      .abortSignal(AbortSignal.any([controller.signal,timeout]))
    if(!live||controller.signal.aborted)return
    if(result.error){
     if(timeout.aborted||result.status>=500)throw Error('Page access check took too long or the server was unavailable.')
     throw result.error
    }
    setState({ready:true,error:'',...result.data})
   }catch(error){
    if(live&&!controller.signal.aborted){
     setState(current=>current.ready&&retryableAccessError(error)?current:
       {...initialAccess,error:String((error as Error)?.message??error)})
    }
   }finally{
    if(pending===controller)pending=undefined
   }
  }
  void load(true)
  const check=()=>{if(document.visibilityState==='visible')void load()}
  const reloadAccess=()=>void load(true)
  const timer=setInterval(check,30000)
  window.addEventListener('focus',check)
  window.addEventListener('online',check)
  window.addEventListener('app-access-changed',reloadAccess)
  return()=>{
   live=false
   pending?.abort()
   clearInterval(timer)
   window.removeEventListener('focus',check)
   window.removeEventListener('online',check)
   window.removeEventListener('app-access-changed',reloadAccess)
  }
 },[revision])
 return <RetryContext.Provider value={retry}><Context.Provider value={state}>{children}</Context.Provider></RetryContext.Provider>
}
export function useAppAccess(){const s=useContext(Context);return {...s,can:(page:AccessPage,section='*')=>{if(!s.ready)return false;if((page==='floor'&&['*','reservations','sections'].includes(section))||(page==='home'&&['*','sections'].includes(section)))return true;if(s.admin&&page==='settings'&&['*','permissions'].includes(section))return true;const root=s.rules.find(r=>r.page===page&&r.section==='*');return root?.allowed!==false&&(s.rules.find(r=>r.page===page&&r.section===section)?.allowed??true)}}}
export function AccessSection({page,section,children}:{page:AccessPage;section:string;children:ReactNode}){const a=useAppAccess();return a.can(page,section)?<div data-theme-section={page+"."+section} style={{display:"contents"}}>{children}</div>:null}
export function AppPageAccess({children}:{children:ReactNode}){const a=useAppAccess(),retry=useContext(RetryContext),{pathname,search}=useLocation();const page=accessPage(pathname),params=new URLSearchParams(search);const section=pathname==='/guest-feedback'?'feedback':pathname==='/reservation-inquiries'?'host':pathname==='/inquiry-studio'?'studio':pathname.startsWith('/training/service')?'service':pathname.startsWith('/training/cocktails')?'cocktails':pathname.startsWith('/training/food')?'food':pathname.includes('/quizzes/build')||pathname.includes('/quizzes/manage')?'builder':pathname.includes('permissions')?'permissions':pathname==='/settings/sales-targets'?'sales':pathname.includes('wording')||pathname.includes('stickers')||pathname==='/appearance'||params.get('view')==='styling'?'styling':page==='settings'&&/forms|point-rules|points-adjustments|awards/.test(pathname)?(/points|awards/.test(pathname)?'points':'forms'):page==='summary'?(pathname.endsWith('/cash')?'cash':'closeouts'):page==='closeout'?(pathname.endsWith('/manager')?'manager':'staff'):page==='team'?'roster':page==='quizzes'?'published':page==='inventory'&&params.get('view')==='history'?'history':page==='posts'&&/write|generate|preset|draft/.test(pathname)?'builder':page==='tasks'?(params.get('view')==='assign'?'assign':params.get('view')==='progress'?'team':params.get('view')==='presets'?'presets':'mine'):'*';if(a.error)return <DesignSection as="section" data-design-block="section.8db2af441861866c4541" className="page"><h1><PageWord id="sectioncopy.1e8c95a1d1250d41907a">{"Access could not be checked"}</PageWord></h1><p role="alert">{a.error}</p><button onClick={retry}><PageWord id="sectioncopy.4e63188e24b37c981bc2">{"Retry"}</PageWord></button></DesignSection>;if(!a.ready)return <p role="status"><PageWord id="sectioncopy.a3a50d54ed02cb79b44f">{"Checking page access…"}</PageWord></p>;if(!a.can(page,section))return <DesignSection as="section" data-design-block="section.94bdab0da9dc9ce6d600" className="page"><h1><PageWord id="sectioncopy.794815eb1f84844badba">{"Page unavailable"}</PageWord></h1><p><PageWord id="sectioncopy.077e7212d90cd3b84519">{"Management has restricted this page for your account."}</PageWord></p></DesignSection>;return <PageCanvas>{children}</PageCanvas>}

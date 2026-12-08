import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import './GuestRewards.css'

type Rewards = {joined:boolean;visits:number}
const tiers = [
  {visits:1, icon:'🥂', name:'First Visit'},
  {visits:3, icon:'⚜️', name:'JusTini’s Regular'},
  {visits:8, icon:'🏆', name:'House Favorite'},
]

function TierBadges({visits}:{visits:number}) {
  const next = tiers.find(tier=>tier.visits>visits)
  return <>
    <p><strong>{visits} completed {visits===1?'visit':'visits'}</strong></p>
    {next&&<div className="guest-rewards-progress">
      <label>Next badge: {next.name}
        <progress max={next.visits} value={visits}/>
      </label>
      <span>{next.visits-visits} more {next.visits-visits===1?'visit':'visits'}</span>
    </div>}
    <ul className="guest-rewards-tiers">{tiers.map(tier=><li key={tier.name} data-earned={visits>=tier.visits}>
      <span aria-hidden="true">{tier.icon}</span>
      <strong>{tier.name}</strong>
      <small>{visits>=tier.visits?'Earned':tier.visits+' '+(tier.visits===1?'visit':'visits')}</small>
    </li>)}</ul>
  </>
}

function useRewards(rpc:string, args:Record<string,string>) {
  const [rewards,setRewards]=useState<Rewards>()
  const [error,setError]=useState('')
  const [revision,retry]=useState(0)
  const params=JSON.stringify(args)
  useEffect(()=>{
    let active=true
    setError('')
    void Promise.resolve(supabase.rpc(rpc,JSON.parse(params)).abortSignal(AbortSignal.timeout(12000))).then(result=>{
      if(!active)return
      if(result.error)throw result.error
      setRewards(result.data)
    }).catch(cause=>{if(active)setError(cause.message||'Could not load rewards.')})
    return()=>{active=false}
  },[rpc,params,revision])
  return {rewards,error,setRewards,retry:()=>retry(value=>value+1)}
}

export function ReservationRewards({token}:{token:string}) {
  const {rewards,error,setRewards,retry}=useRewards('guest_rewards_reservation',{p_token:token})
  const [pass,setPass]=useState('')
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const locked=useRef(false)
  const passKey=useRef('')
  async function getPass() {
    if(locked.current)return
    locked.current=true
    setBusy(true)
    setNotice('')
    try {
      if(!passKey.current) passKey.current=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('')
      const result=await supabase.rpc('guest_rewards_reservation',{p_token:token,p_pass:passKey.current}).abortSignal(AbortSignal.timeout(12000))
      if(result.error)throw result.error
      setRewards(result.data)
      setPass(window.location.origin+'/guest-rewards#pass='+passKey.current)
    } catch(cause) {
      setNotice((cause as Error).message||'Could not open your rewards pass.')
    } finally {
      locked.current=false
      setBusy(false)
    }
  }
  return <section className="guest-rewards" aria-label="JusTini’s Rewards">
    <h2>JusTini’s Rewards</h2>
    {error?<p role="status">Rewards could not load. <button type="button" onClick={retry}>Try again</button></p>
      :!rewards?<p role="status">Loading rewards…</p>:<>
        {!rewards.joined&&<p>Join to track completed reservation visits and unlock tier badges.</p>}
        <TierBadges visits={rewards.visits}/>
        {pass?<div>
          <p>Save your private rewards pass to check your badges after your visit.</p>
          <a href={pass}>Open rewards pass</a>{' '}
          <button type="button" onClick={()=>void navigator.clipboard.writeText(pass).then(
            ()=>setNotice('Rewards link copied.'),()=>setNotice('Open the rewards pass and copy the link from your browser.')
          )}>Copy link</button>
        </div>:<button type="button" disabled={busy} onClick={()=>void getPass()}>
          {busy?'Getting your pass…':rewards.joined?'Get my rewards pass':'Join JusTini’s Rewards'}
        </button>}
      </>}
    {notice&&<p role="status">{notice}</p>}
  </section>
}

function PassContent({pass}:{pass:string}) {
  const {rewards,error,retry}=useRewards('guest_rewards_pass',{p_pass:pass})
  return error?<p role="alert">{error}</p>:rewards?<>
    <TierBadges visits={rewards.visits}/>
    <button type="button" onClick={retry}>Refresh rewards</button>
  </>:<p role="status">Loading your rewards…</p>
}

export function GuestRewardsPage() {
  const readPass=()=>new URLSearchParams(window.location.hash.slice(1)).get('pass')??''
  const [pass,setPass]=useState(readPass)
  useEffect(()=>{
    const update=()=>setPass(readPass())
    const referrer=document.createElement('meta')
    referrer.name='referrer'
    referrer.content='no-referrer'
    document.head.append(referrer)
    window.addEventListener('hashchange',update)
    return()=>{referrer.remove();window.removeEventListener('hashchange',update)}
  },[])
  return <main className="page guest-rewards-page">
    <h1>JusTini’s Rewards</h1>
    {/^[0-9a-f]{64}$/.test(pass)?<PassContent key={pass} pass={pass}/>:<p>Open your private rewards pass or join from a reservation confirmation.</p>}
    <p><a href="/privacy">Privacy</a></p>
  </main>
}

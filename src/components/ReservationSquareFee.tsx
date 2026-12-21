import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

type Fee = {available?:boolean;paid?:boolean;amount?:number;baseline?:number;arrivals?:number|null;reason?:string;noShow?:boolean;retry?:boolean}
const dollars = (cents:number) => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100)

export function ReservationSquareFee({location,id}:{location:string;id:string}){
 const [manager,setManager]=useState(false)
 const [fee,setFee]=useState<Fee|null>(null)
 const [arrivals,setArrivals]=useState('')
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const lock=useRef(false)

 useEffect(()=>{
  let active=true
  void Promise.resolve(supabase.rpc('mod_is_manager',{p_location_id:location}))
   .then(result=>{if(active)setManager(result.data===true&&!result.error)})
   .catch(()=>{if(active)setManager(false)})
  return()=>{active=false}
 },[location])

 const count=Number(arrivals)
 const valid=arrivals!==''&&Number.isInteger(count)&&count>=0&&count<=500
 const amount=valid?Math.max((fee?.baseline??0)-count,0)*2500:0

 async function run(action:'preview'|'charge'){
  if(lock.current)return
  if(action==='charge'&&(!valid||!amount||!window.confirm('Submit '+dollars(amount)+' to Square Sandbox?')))return
  lock.current=true;setBusy(true);setError('')
  try{
   const result=await supabase.functions.invoke('reservation-square-fee',{body:{action,location,id,arrivals:count,amount}})
   if(result.error){
    const details=await result.error.context?.json?.().catch(()=>null)
    throw Error(details?.error||'Could not check the Square Sandbox fee.')
   }
   const value=result.data as Fee
   setFee(value)
   if(action==='preview')setArrivals(value.arrivals==null?'':String(value.arrivals))
  }catch(error){
   setError((error as Error).message)
  }finally{
   lock.current=false;setBusy(false)
  }
 }

 if(!manager)return null
 return <details>
  <summary>Reservation fee · Square Sandbox</summary>
  <p>Test payments use the card saved in Square Sandbox. They do not move real money.</p>
  <button type="button" disabled={busy} onClick={()=>void run('preview')}>{busy?'Working…':'Review test fee'}</button>
  {fee?.paid?<p role="status">Square Sandbox payment recorded · {dollars(fee.amount??0)}</p>:fee?.available?<>
   <p>Headcount for the fee · {fee.baseline}</p>
   <label>Guests who arrived<input type="number" min={0} max={500} step={1} value={arrivals}
     disabled={busy||fee.noShow||fee.retry} onChange={event=>setArrivals(event.target.value)}/></label>
   {valid&&<p>{Math.max((fee.baseline??0)-count,0)} missing · {dollars(amount)}</p>}
   <button type="button" disabled={busy||!valid||amount===0} onClick={()=>void run('charge')}>
    {fee.retry?'Retry same Sandbox payment':'Charge test fee'}
   </button>
  </>:fee?.reason&&<p role="status">{fee.reason}</p>}
  {error&&<p role="alert">{error}</p>}
 </details>
}

import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

type Fee = {available?:boolean;paid?:boolean;amount?:number;baseline?:number;arrivals?:number|null;reason?:string;noShow?:boolean;retry?:boolean}
const dollars = (cents:number) => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100)

export function ReservationSquareFee({location,id,live=false}:{location:string;id:string;live?:boolean}){
 const [manager,setManager]=useState(false)
 const [fee,setFee]=useState<Fee|null>(null)
 const [arrivals,setArrivals]=useState('')
 const [feeTotal,setFeeTotal]=useState('')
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
 const maximum=valid?Math.max((fee?.baseline??0)-count,0)*2500:0
 const editedAmount=/^\d{1,5}(?:\.\d{0,2})?$/.test(feeTotal)?Math.round(Number(feeTotal)*100):NaN
 const amount=live&&fee?.retry?(fee.amount??0):live&&feeTotal!==''?editedAmount:maximum
 const totalAllowed=Number.isSafeInteger(amount)&&amount>=0&&(fee?.retry||amount<=maximum)
 const canCharge=valid&&totalAllowed&&amount>0

 async function run(action:'preview'|'charge'){
  if(lock.current)return
  if(action==='charge'&&(!canCharge||!window.confirm('Submit '+dollars(amount)+(live?' as a real charge to the guest’s card?':' to Square Sandbox?'))))return
  lock.current=true;setBusy(true);setError('')
  try{
   const result=await supabase.functions.invoke(live?'reservation-square-live-fee':'reservation-square-fee',{body:{action,location,id,arrivals:count,amount,confirmCharge:action==='charge'}})
   if(result.error){
    const details=await result.error.context?.json?.().catch(()=>null)
    throw Error(details?.error||'Could not check the Square reservation fee.')
   }
   const value=result.data as Fee
   setFee(value)
   if(action==='preview'){
    setArrivals(value.arrivals==null?'':String(value.arrivals))
    setFeeTotal('')
   }
  }catch(error){
   setError((error as Error).message)
  }finally{
   lock.current=false;setBusy(false)
  }
 }

 if(!manager)return null
 return <details>
  <summary>{live?"Reservation fee · Live Square":"Reservation fee · Square Sandbox"}</summary>
  <p>{live?"Review the guest’s authorized fee and final attendance. Submitting a live fee charges the card on file.":"Test payments use the card saved in Square Sandbox. They do not move real money."}</p>
  <button type="button" disabled={busy} onClick={()=>void run('preview')}>{busy?'Working…':live?'Review live fee':'Review test fee'}</button>
  {fee?.paid?<p role="status">{live?"Live Square payment recorded":"Square Sandbox payment recorded"} · {dollars(fee.amount??0)}</p>:fee?.available?<>
   <p>Headcount for the fee · {fee.baseline}</p>
   <label>Guests who arrived<input type="number" min={0} max={500} step={1} value={arrivals}
     disabled={busy||fee.noShow||fee.retry} onChange={event=>setArrivals(event.target.value)}/></label>
   {valid&&<p>{Math.max((fee.baseline??0)-count,0)} missing · Calculated fee {dollars(maximum)}</p>}
   {live&&valid&&<label>Total fee ($)<input type="text" inputMode="decimal" value={fee.retry?(amount/100).toFixed(2):feeTotal}
     placeholder={(maximum/100).toFixed(2)} maxLength={8} disabled={busy||fee.retry}
     onChange={event=>setFeeTotal(event.target.value)}/></label>}
   {live&&valid&&!totalAllowed&&<p role="alert">Enter a dollar amount up to {dollars(maximum)}, with at most two decimal places.</p>}
   {live&&valid&&totalAllowed&&<p role="status">Total to charge · {dollars(amount)}</p>}
   <button type="button" disabled={busy||!canCharge} onClick={()=>void run('charge')}>
    {fee.retry?'Retry same payment':live?'Charge guest card':'Charge test fee'}
   </button>
  </>:fee?.reason&&<p role="status">{fee.reason}</p>}
  {error&&<p role="alert">{error}</p>}
 </details>
}

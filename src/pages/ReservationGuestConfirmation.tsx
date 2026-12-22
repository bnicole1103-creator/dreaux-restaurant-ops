import {ReservationSquareSandbox} from '../components/ReservationSquareSandbox'
import {ReservationRewards} from '../components/GuestRewards'
import '../components/CanceledReservationActions.css'
import {time12} from '../lib/time12'
import {useCallback,useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'
import {usePolicyContact} from './ReservationPrivacy'
type GuestBooking={
 canceled?:boolean
 square_card_required?:boolean
 guest_name?:string
 date:string
 time:string
 guests:number
 booking_confirmed:boolean
 policy_accepted:boolean
 house_rules:null|{id:string;title:string;body:string}
}
const readToken=()=>new URLSearchParams(window.location.hash.slice(1)).get('token')??''
export function ReservationGuestConfirmation(){
 const [token,setToken]=useState(readToken),[booking,setBooking]=useState<GuestBooking|null>(null),[busy,setBusy]=useState<'confirm'|'cancel'|null>(null),[error,setError]=useState('')
 const [cardSaved,setCardSaved]=useState(false)
 const markCardSaved=useCallback(()=>setCardSaved(true),[])
 const {contact,error:contactError}=usePolicyContact();const sequence=useRef(0),lock=useRef(false)
 useEffect(()=>{const change=()=>{sequence.current++;lock.current=false;setBusy(null);setToken(readToken());setBooking(null);setCardSaved(false);setError('')};window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change)},[])
 useEffect(()=>{const ref=document.createElement('meta');ref.name='referrer';ref.content='no-referrer';document.head.append(ref);const ticket=++sequence.current;setBooking(null);if(!token){setError('This link is missing its private reservation code. Ask JusTini’s for a new link.');return()=>{sequence.current++;ref.remove()}}void Promise.resolve(supabase.rpc('reservation_guest_link_view',{p_token:token}).abortSignal(AbortSignal.timeout(15000))).then(r=>{if(ticket!==sequence.current)return;if(r.error)setError(r.error.message);else{setBooking(r.data);setError('')}}).catch(e=>{if(ticket===sequence.current)setError(String(e?.message??'Could not load this reservation. Reopen your link.'))});return()=>{sequence.current++;ref.remove()}},[token])
 async function submit(){
  if(lock.current)return
  if(booking?.canceled||!booking?.house_rules||(booking.booking_confirmed&&booking.policy_accepted))return
  lock.current=true;const ticket=sequence.current;setBusy('confirm');setError('')
  try{if(contact?.version!=='2026-11-06-reservation-sms-v2')throw Error('The restaurant needs to update online confirmation. Contact JusTini’s directly.');const r=await supabase.rpc('reservation_guest_link_respond_v3',{p_token:token,p_booking:true,p_accept_rules:true,p_policy_id:booking.house_rules.id,p_sms:false,p_email:false,p_version:contact.version}).abortSignal(AbortSignal.timeout(20000));if(ticket!==sequence.current)return;if(r.error)throw r.error;setBooking(r.data)}catch(e){if(ticket===sequence.current)setError(String((e as Error).message??e))}finally{if(ticket===sequence.current){lock.current=false;setBusy(null)}}
 }
 async function cancel(){
  if(lock.current||!booking||booking.canceled)return
  if(!window.confirm('Cancel this reservation? JusTini’s will release your booking.'))return
  lock.current=true;const ticket=sequence.current;setBusy('cancel');setError('')
  try{
   const r=await supabase.rpc('reservation_guest_link_cancel',{p_token:token}).abortSignal(AbortSignal.timeout(20000))
   if(ticket!==sequence.current)return
   if(r.error)throw r.error
   if(r.data?.canceled!==true)throw Error('We could not verify the cancellation. Reopen your link to check.')
   setBooking({...booking,canceled:true})
  }catch(e){if(ticket===sequence.current)setError(String((e as Error).message??e))}
  finally{if(ticket===sequence.current){lock.current=false;setBusy(null)}}
 }
 const ready=!!booking?.house_rules&&contact?.ready&&contact.version==='2026-11-06-reservation-sms-v2'
 const confirmed=booking?.policy_accepted&&booking?.booking_confirmed
 const sandboxTest=new URLSearchParams(window.location.hash.slice(1)).get('square-test')==='1'
 return <main className="page" style={{maxWidth:760,margin:'24px auto',padding:24}}>
  <h1>Confirm your JusTini’s reservation</h1>
  {(error||contactError)&&<p role="alert">{error||contactError}</p>}
  {booking?.canceled ? <p role="status" className="reservation-canceled"><strong>Your reservation is canceled.</strong></p> : booking ? <>
   {booking.guest_name&&<p><strong>{booking.guest_name}</strong></p>}
   <p>{booking.date} at {time12(booking.time)} Central · {booking.guests} {booking.guests===1?'guest':'guests'}</p>
   {sandboxTest ? booking.guests>=5?<ReservationSquareSandbox key={token} token={token}/>:<p>Square Sandbox card testing is available for parties of five or more.</p> : <>
   {confirmed ? <p role="status"><strong>Your reservation is confirmed.</strong></p> : <>
    {booking.house_rules&&(booking.square_card_required?<section>
     <h2>{booking.house_rules.title}</h2>
     <div style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{booking.house_rules.body}</div>
     <p><strong>Card required for parties of 5 or more.</strong> Your booking isn’t complete until you add a card on file and tap Confirm reservation. There’s no charge at booking.</p>
     <p>Your whole party must arrive within 15 minutes of your reservation time. After that, the reservation is canceled and seating is based on walk-in availability.</p>
     <p>Update your party size at least 24 hours ahead. JusTini’s may charge $25 per missing guest based on the headcount at that cutoff, including a full no-show. For bookings made within 24 hours, the original headcount applies.</p>
     <ReservationSquareSandbox key={token} token={token} live onSaved={markCardSaved}/>
    </section>:<details>
     <summary>{booking.house_rules.title}</summary>
     <div style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{booking.house_rules.body}</div>
    </details>)}
    <p>By confirming, you agree to the house rules above.</p>
    <button type="button" className="primary-button" disabled={!!busy||!ready||(booking.square_card_required&&!cardSaved)} onClick={()=>void submit()}>
     {busy==='confirm'?'Confirming…':'Confirm reservation'}
    </button>
    {!ready&&<p role="alert">Ask JusTini’s for a fresh confirmation link.</p>}
   </>}
   <button type="button" disabled={!!busy} onClick={()=>void cancel()}>
    {busy==='cancel'?'Canceling…':'Cancel reservation'}
   </button>
   </>}
  </> : !error&&<p role="status">Loading your reservation…</p>}
  {confirmed&&!sandboxTest&&!booking?.canceled&&<ReservationRewards key={token} token={token}/>}
  {contact?.ready&&<p>Questions or changes? <a href={'mailto:'+contact.email}>{contact.email}</a> · {contact.phone}</p>}
  <p><a href="/privacy">Privacy Policy & Messaging Terms</a></p>
 </main>
}

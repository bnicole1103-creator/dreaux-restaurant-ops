import {MarkConfirmationLinkSent} from './MarkConfirmationLinkSent'
import {useEffect,useRef,useState} from 'react'
import {readConfirmation,createStaffConfirmationLink,createStaffCardReminderLink} from '../lib/confirmationSummary'
import {watchGuestRefresh} from '../lib/guestContact'
import {notifyReservationsChanged} from '../lib/reservationSync'
import {confirmationInvitation,confirmationOrigin,confirmationWorkflowLabel,guestConfirmationLabel,reservationCardReminder,type ConfirmationState} from '../lib/reservationConfirmation'
import {ReservationLinkContact} from './ReservationLinkContact'
import {ReservationMessagesButton} from './ReservationMessagesButton'
import {TaskDialog} from './TaskDialog'
import './ReservationConfirmationActions.css'

export function ReservationConfirmationActions({location,reservationId,status,initiallyOpen=false,compact=false,onClose,onOpen}:{onOpen?:()=>void;location:string;reservationId:string;status?:string|null;initiallyOpen?:boolean;compact?:boolean;onClose?:()=>void}){
 const [audit,setAudit]=useState<ConfirmationState|null>(null),[loaded,setLoaded]=useState(false),[error,setError]=useState(''),[dialog,setDialog]=useState(initiallyOpen),[link,setLink]=useState(''),[busy,setBusy]=useState(false),[actionError,setActionError]=useState(''),[revision,setRevision]=useState(0)
 const [reminder,setReminder]=useState(false)
 const [confirmReminder,setConfirmReminder]=useState(false)
 const [cancellationDraft,setCancellationDraft]=useState(false)
 const cancelled=['cancelled','canceled'].includes((status??'').toLowerCase())
 const host=useRef<HTMLElement|null>(null),lock=useRef(false),identity=useRef('');identity.current=location+':'+reservationId
 useEffect(()=>{
  let live=true,sequence=0;setAudit(null);setLoaded(false);setError('')
  const refresh=()=>{const ticket=++sequence;void readConfirmation(location,reservationId).then(value=>{if(live&&sequence===ticket){setAudit(value);if(!value?.valid)setLink('');setLoaded(true);setError('')}}).catch(e=>{if(live&&sequence===ticket){setAudit(null);setLoaded(false);setError(e.message)}})}
  refresh();const stop=watchGuestRefresh(()=>{if(host.current?.getClientRects().length)refresh()},location);return()=>{live=false;sequence++;stop()}
 },[location,reservationId,revision])
 useEffect(()=>{setLink('');setReminder(false);setConfirmReminder(false);setCancellationDraft(false);setDialog(initiallyOpen);setActionError('')},[location,reservationId,initiallyOpen])
 const active=!['cancelled','canceled','removed','expired','no_show','completed','departed','seated'].includes((status??'').toLowerCase())
 const needsCard=active&&audit?.confirmation_open!==false&&audit?.square_card_required===true&&audit.square_card_saved!==true&&guestConfirmationLabel(audit)!=='Confirmed'
 const canDraftCancellation=cancelled||(active&&audit?.square_card_required===true&&audit.square_card_saved!==true)
 const canRemind=active&&loaded&&audit?.confirmation_open!==false&&!needsCard&&guestConfirmationLabel(audit)!=='Confirmed'
 function openDialog(){
  setActionError('');setReminder(false);setConfirmReminder(false)
  if(onOpen)onOpen()
  else setDialog(true)
 }
 async function generate(forReminder=false){
  if(lock.current)return
  lock.current=true;setBusy(true);setActionError('');setDialog(true)
  const key=identity.current
  try{
   {const r=await (forReminder?createStaffCardReminderLink(location,reservationId):createStaffConfirmationLink(reservationId));if(r.error)throw Error(r.error.message);if(!r.data?.token)throw Error('Confirmation link was not returned.');if(identity.current!==key)return;setLink(confirmationOrigin+'/reservation-confirmation#token='+r.data.token);setRevision(v=>v+1);notifyReservationsChanged()}
  }catch(e){if(identity.current===key)setActionError(String((e as Error).message??e))}finally{lock.current=false;if(identity.current===key)setBusy(false)}
 }
 function openReminder(){
  setActionError('');setReminder(true);setConfirmReminder(false);setDialog(true)
 }
 function openConfirmationReminder(){
  setActionError('');setReminder(false);setConfirmReminder(true);setDialog(true)
 }
 const message=confirmReminder?'Hi, this is JusTini’s New Orleans. You haven’t confirmed your reservation yet. Will you still be joining us? If so, please tap Confirm in the link below to secure your booking. If we don’t receive your confirmation, your reservation will be canceled. Thank you!\n\n'+link:reminder?reservationCardReminder(link):confirmationInvitation(link,false,audit?.square_card_required===true&&audit.square_card_saved!==true)
 const confirmationLabel=error?'Unavailable':loaded?(active||guestConfirmationLabel(audit)==='Confirmed'?confirmationWorkflowLabel(audit):'Not confirmed'):'Loading…'
 const cancellationMessage='Hi, this is JusTini’s New Orleans. Your reservation was canceled because we did not receive the required card on file. If you’d like to rebook, please submit a new inquiry. We’ll move forward based on availability at that time. Thank you for understanding!'
 const confirmationControls=<>
  {canDraftCancellation&&!initiallyOpen&&<button type="button" onClick={()=>setCancellationDraft(true)}>Draft missing-card cancellation message</button>}
  {error&&<span role="alert">{error} <button type="button" onClick={()=>setRevision(v=>v+1)}>Retry confirmation status</button></span>}
  {active&&!initiallyOpen&&audit?.confirmation_open!==false&&<span className="reservation-confirmation-buttons"><button type="button" disabled={busy} onClick={openDialog}>{audit?.link_sent_at?'Resend confirmation link':'Send confirmation link'}</button><button type="button" disabled={busy} onClick={openDialog}>Open Messages</button></span>}
  {canRemind&&!initiallyOpen&&<button type="button" disabled={busy} onClick={openConfirmationReminder}>Send confirmation reminder</button>}
  {needsCard&&!initiallyOpen&&<button type="button" disabled={busy} onClick={openReminder}>Send add-card reminder</button>}
  {active&&!initiallyOpen&&audit?.link_id&&!audit.link_sent_at&&guestConfirmationLabel(audit)!=='Confirmed'&&
   <MarkConfirmationLinkSent key={audit.link_id} location={location} reservationId={reservationId} linkId={audit.link_id}
    onSaved={sentAt=>{setAudit(previous=>previous?{...previous,link_sent_at:sentAt}:previous);setRevision(v=>v+1)}}/>}
 </>
 const Container=compact?'div':'span'
 return <Container ref={node=>{host.current=node}} className={compact?'reservation-confirmation-actions floor-compact-confirmation':'reservation-confirmation-actions'}>
  {compact ? <details><summary aria-label={'Guest confirmation: '+confirmationLabel}>{confirmationLabel==='Needs confirmation link sent'?'Link needed':confirmationLabel}</summary>{confirmationControls}</details>
    : <><strong role="status" className={loaded&&guestConfirmationLabel(audit)==='Confirmed'?'guest-confirmed':'guest-unconfirmed'}>Guest confirmation: {confirmationLabel}</strong>{confirmationControls}</>}
  {canDraftCancellation&&cancellationDraft&&<TaskDialog title="Missing-card cancellation message" onClose={()=>setCancellationDraft(false)}>
   <p>{cancelled?'Use this draft only if the reservation was canceled because the required card wasn’t added.':'You can prepare this draft now. Cancel the reservation before sending it to the guest.'}</p>
   <label>Guest message<textarea readOnly rows={5} value={cancellationMessage} onFocus={event=>event.currentTarget.select()}/></label>
   <ReservationMessagesButton location={location} reservationId={reservationId} message={cancellationMessage}/>
  </TaskDialog>}
  {dialog&&<TaskDialog title={reminder?"Send add-card reminder":confirmReminder?"Send confirmation reminder":"Generate confirmation link"} busy={busy} onClose={()=>{setDialog(false);onClose?.()}}>
   <ReservationLinkContact location={location} reservationId={reservationId}/>
   {canRemind&&!confirmReminder&&<button type="button" disabled={busy} onClick={openConfirmationReminder}>Send confirmation reminder</button>}
   {needsCard&&!reminder&&<button type="button" disabled={busy} onClick={openReminder}>Send add-card reminder</button>}
   <p>{reminder?"Prepare a secure link so the guest can add a card and confirm.":"Generate a link to open a prefilled message."}</p>
   {!link&&audit?.link_id&&!audit.link_sent_at&&guestConfirmationLabel(audit)!=='Confirmed'&&
    <MarkConfirmationLinkSent key={audit.link_id} location={location} reservationId={reservationId} linkId={audit.link_id} onSaved={()=>setRevision(v=>v+1)}/>}
   {(audit?.expires_at||audit?.responded_at)&&<p role="note">Generating a replacement link will stop the previous link from working. The guest will need to confirm again.</p>}
   {(!reminder||!link)&&<button type="button" disabled={busy||!loaded||audit?.confirmation_open===false||(reminder&&!needsCard)||(confirmReminder&&!canRemind)} onClick={()=>void generate(reminder)}>{busy?'Generating…':reminder?'Prepare reminder link':link?'Generate replacement link':'Generate link'}</button>}
   {!loaded&&<p role="status">{error||'Loading confirmation status…'}{error&&<button type="button" onClick={()=>setRevision(v=>v+1)}>Retry</button>}</p>}
   {busy&&<p role="status">Preparing confirmation link…</p>}{actionError&&<p role="alert">{actionError}</p>}
   {!busy&&!actionError&&loaded&&link&&(!reminder||needsCard)&&(!confirmReminder||canRemind)&&<><ReservationMessagesButton key={link+String(reminder)} location={location} reservationId={reservationId} message={message}/><label>{reminder||confirmReminder?"Reminder message":"Confirmation message"}<textarea readOnly rows={6} value={message}/></label><MarkConfirmationLinkSent key={link} location={location} reservationId={reservationId} link={link} onSaved={()=>setRevision(v=>v+1)}/></>}
  </TaskDialog>}
 </Container>
}

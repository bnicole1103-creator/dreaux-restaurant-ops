import {useRef,useState} from 'react'
import {inquiryReservationFields} from '../lib/inquiryReservationFields'
import {messageComposerUrl} from '../lib/messageComposer'
import type {InquiryReservationSource} from './InquiryReservationDialog'

const eventDateFormat=new Intl.DateTimeFormat('en-US',{
  weekday:'long',month:'long',day:'numeric',timeZone:'UTC',
})

function formatEventDate(date:string){
  if(!date)return ''
  const day=new Date(date+'T12:00:00Z')
  if(!Number.isFinite(day.getTime())||day.toISOString().slice(0,10)!==date)return ''
  return eventDateFormat.format(day)
}

function followUp(event:string,date:string,attached:boolean){
  const detail=event.trim()||'large-party reservation'
  const article=/^[aeiou]/i.test(detail)?'an':'a'
  const occasion=/^(?:a|an|the)\s/i.test(detail)?detail:article+' '+detail
  const when=formatEventDate(date)
  const next=attached
    ? 'Please review the attached event information and let us know if you have any questions or would like to move forward with your booking.'
    : 'Please let us know if you have any questions or would like to move forward with your booking.'
  return `Hi! This is JusTini’s reaching out regarding your request for ${occasion}${when?' on '+when:''}. ${next} We look forward to the opportunity to host you and your guests!`
}

export function LargePartyFollowUp({inquiry}:{inquiry:InquiryReservationSource}){
  const {date,phone}=inquiryReservationFields(inquiry)
  const occasion=Object.entries(inquiry.details).find(([key,value])=>
    /^(?:occasion|event type|event_type)$/i.test(key)&&typeof value==='string'&&value.trim()
  )?.[1]
  const type=String(inquiry.details.Type??'')
  const initialEvent=typeof occasion==='string'?occasion.trim():type==='private_party'?'private party':'large-party reservation'
  const [event,setEvent]=useState(initialEvent)
  const [attached,setAttached]=useState(false)
  const [draft,setDraft]=useState('')
  const [feedback,setFeedback]=useState('')
  const draftField=useRef<HTMLTextAreaElement>(null)
  const href=messageComposerUrl(phone,draft,/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent))
  const eventDate=formatEventDate(date)

  async function copy(){
    try{
      await navigator.clipboard.writeText(draft)
      setFeedback('Message copied.')
    }catch{
      draftField.current?.focus()
      draftField.current?.select()
      setFeedback('Select and copy the message above.')
    }
  }

  return <details>
    <summary>Large-party follow-up message</summary>
    <div className="reservation-hub-controls">
      <label>Event or occasion<input value={event} maxLength={120} placeholder="Private brunch" onChange={e=>setEvent(e.target.value)}/></label>
      <label><input type="checkbox" checked={attached} onChange={e=>setAttached(e.target.checked)}/> I’ll attach the event information</label>
      <button type="button" onClick={()=>{setDraft(followUp(event,date,attached));setFeedback('')}}>Generate message</button>
    </div>
    {eventDate&&<p>Requested date · {eventDate}</p>}
    {draft&&<>
      <label>Message draft<textarea ref={draftField} rows={6} value={draft} onChange={e=>{setDraft(e.target.value);setFeedback('')}}/></label>
      <div className="reservation-hub-controls">
        <button type="button" disabled={!draft.trim()} onClick={()=>void copy()}>Copy message</button>
        {href&&<a href={href}>Open in Messages</a>}
      </div>
      {attached&&<p>Attach the event information before sending.</p>}
    </>}
    {feedback&&<p role="status">{feedback}</p>}
  </details>
}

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

function followUp(name:string,event:string,size:string,date:string,attached:boolean){
  const greeting=name?'Hi '+name+'!':'Hi!'
  const occasion=event.trim()||'dinner'
  const party=size?' for '+size+' '+(size==='1'?'guest':'guests'):''
  const when=formatEventDate(date)
  const next=attached
    ? 'I’ve attached our private event information for you to review.'
    : 'I’d be happy to share our private event information if you’re interested.'
  return `${greeting} This is Athena from JusTini’s. I’m reaching out about your ${occasion} request${party}${when?' on '+when:''}. We offer traditional dining for parties of up to 15 guests. Parties of 16 or more must be booked as private events. ${next} Please let me know if you have any questions or would like to move forward!`
}

export function LargePartyFollowUp({inquiry}:{inquiry:InquiryReservationSource}){
  const {name,date,phone,size}=inquiryReservationFields(inquiry)
  const occasion=Object.entries(inquiry.details).find(([key,value])=>
    /^(?:occasion|event type|event_type)$/i.test(key)&&typeof value==='string'&&value.trim()
  )?.[1]
  const type=String(inquiry.details.Type??'')
  const initialEvent=typeof occasion==='string'?occasion.trim():type==='private_party'?'private party':'dinner'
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
      <button type="button" onClick={()=>{setDraft(followUp(name,event,size,date,attached));setFeedback('')}}>Generate message</button>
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

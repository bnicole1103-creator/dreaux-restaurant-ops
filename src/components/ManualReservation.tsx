import {ReservationDateBlocks} from './ReservationBlockNotice'
import { seatingOptions, type SeatingPreference } from '../lib/reservationSeating'
import { useAppAccess } from './AppAccess'
import { TaskDialog } from './TaskDialog'
import {OperationsAssistant} from './OperationsAssistant'
import {TableMapChoice} from './TableMapChoice'
import {PartySizeInput} from './PartySizeInput'
import '../pages/FloorPhone.css'
import {BookingDayPreview} from './BookingDayPreview'
import {ArrivalOptionsError,saveVerifiedReservation} from '../lib/saveVerifiedReservation'
import {TimeInput12} from './TimeInput12'
import {ReservationFileUpload} from './ReservationFileUpload'
import {notifyReservationsChanged} from '../lib/reservationSync'
import {FloorFloatingPanel} from './FloorFloatingPanel'
// page-designer-instrumented
import { PageWord, PageInput, PageOption } from "./PageDesign"
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../lib/supabase'
import './ManualReservation.css'
const ReservationInquiryPage = lazy(() => import('../pages/ReservationInquiryPage')
  .then(module => ({ default: module.ReservationInquiryPage })))

export const reservationToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
export function ManualReservation({location,organization,onClose,onSaved,initialDate,floating=false,savedReservations,externalEditorState}:{savedReservations?:ReactNode;externalEditorState?:{busy:boolean;dirty:boolean};floating?:boolean;initialDate?:string;location:string;organization:string;tables:{id:string;table_name:string}[];onClose:()=>void;onSaved:(message:string)=>void}){
 const access = useAppAccess()
 const canOpenInquiry = access.can('guests', 'host')
 const [inquiryDate, setInquiryDate] = useState<string | null>(null)
 const [inquiryEditor, setInquiryEditor] = useState({ busy: false, dirty: false })

 function closeInquiry() {
  if (inquiryEditor.busy) return
  if (inquiryEditor.dirty && !window.confirm('Discard this unsaved inquiry?')) return
  setInquiryDate(null)
  setInquiryEditor({ busy: false, dirty: false })
 }

 const [seating,setSeating]=useState<SeatingPreference>('indoor')
 const [chosenTables,setChosenTables]=useState<string[]>([])
 const [overrideAllowed,setOverrideAllowed]=useState(false),[override,setOverride]=useState(false),[overrideReason,setOverrideReason]=useState('')
 const [name,setName]=useState(''),[date,setDate]=useState(()=>initialDate??reservationToday()),[time,setTime]=useState(''),[size,setSize]=useState(''),[phone,setPhone]=useState(''),[email,setEmail]=useState(''),[room,setRoom]=useState(''),[rooms,setRooms]=useState<string[]>([]),[occasion,setOccasion]=useState(''),[notes,setNotes]=useState(''),[birthday,setBirthday]=useState(false),[vip,setVip]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');const dialog=useRef<HTMLDivElement>(null);const [suggestions,setSuggestions]=useState<{time:string;label:string}[]>([])
 function close(){if(busy||externalEditorState?.busy)return;if((externalEditorState?.dirty||name||time||phone||email||room||seating!=='indoor'||occasion||notes||chosenTables.length||birthday||vip||size!==''||date!==(initialDate??reservationToday()))&&!window.confirm('Discard this unsaved reservation?'))return;onClose()}
 useEffect(()=>{if(floating)return;const old=document.activeElement as HTMLElement|null;const previous=document.body.style.overflow;document.body.style.overflow='hidden';dialog.current?.querySelector<HTMLInputElement>('input')?.focus();return()=>{document.body.style.overflow=previous;old?.focus()}},[])
 useEffect(()=>{let live=true;void supabase.from('rooms').select('name').eq('location_id',location).eq('is_active',true).order('display_order').then(r=>{if(live&&!r.error)setRooms((r.data??[]).map(x=>x.name))});return()=>{live=false}},[location])
 const saveLock=useRef(false),request=useRef({body:'',id:crypto.randomUUID()})
 useEffect(()=>{setOverrideAllowed(false);setOverride(false);setOverrideReason('')},[date,time,size,room,seating,chosenTables])
 async function save(){if(saveLock.current)return;saveLock.current=true;setBusy(true);setError('');try{const values={table_ids:chosenTables,organization_id:organization,guest_name:name.trim(),phone:phone.trim(),email:email||null,reservation_date:date,reservation_time:time,party_size:size.trim()?Number(size):null,dining_area:room||null,occasion:occasion||null,notes:notes||null,is_birthday:birthday||/birthday/i.test(occasion+' '+notes),is_vip:vip};const body=JSON.stringify(values);if(request.current.body!==body)request.current={body,id:crypto.randomUUID()};const r=await saveVerifiedReservation(location,request.current.id,values,undefined,undefined,override?overrideReason:undefined,seating,true);if(!r)return;notifyReservationsChanged();onSaved(override?'Overbooked reservation saved. Tables pending; guest confirmation has not been sent.':'Booking saved with verified capacity. Guest confirmation has not been sent.');onClose()}catch(e){if(e instanceof ArrivalOptionsError){setOverrideAllowed(e.canOverride);if(!e.canOverride)setOverride(false)}setSuggestions(e instanceof ArrivalOptionsError?e.options:[]);setError(String((e as {message?:string}).message??e))}finally{saveLock.current=false;setBusy(false)}}
 const content=<div data-design-block="copy.32ab025cc694e336.1" ref={dialog} role="dialog" aria-modal={floating?undefined:true} aria-labelledby="manual-reservation-title" className="manual-reservation-dialog" onKeyDown={e=>{if(e.key==='Escape'&&!busy)close();if(e.key==='Tab'&&!floating){const fields=Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')??[]);const first=fields[0],last=fields[fields.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()}}}}><div className="floor-popup-closebar"><button type="button" className="floor-popup-close" aria-label="Close reservation" disabled={busy} onClick={close}>×</button></div><h2 data-design-block="copy.b5c98999def838a1.1" id="manual-reservation-title"><PageWord id="copy.457626e4a06fda59.1">Add reservation</PageWord></h2>
 {canOpenInquiry && <button type="button" disabled={busy || externalEditorState?.busy}
   onClick={() => setInquiryDate(date)}>Add Inquiry</button>}
 {savedReservations}<ReservationFileUpload location={location} organization={organization} initialDate={date} onSaved={onSaved}/><form data-design-block="copy.a13f107afdfc216f.1" onSubmit={e=>{e.preventDefault();void save()}}><fieldset data-design-block="copy.27ecfd3d42a1efab.1" disabled={busy||externalEditorState?.busy||externalEditorState?.dirty}><label data-design-block="copy.9ba5b99037a69a46.1"><PageWord id="copy.028c72cd5153710b.1">Guest name</PageWord><input maxLength={200} value={name} onChange={e=>setName(e.target.value)}/></label><div data-design-block="copy.daac7e43abbf2e47.1" className="manual-reservation-grid"><label data-design-block="copy.9ba5b99037a69a46.2"><PageWord id="copy.a3174fce33245c50.1">Date</PageWord><input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label data-design-block="copy.9ba5b99037a69a46.3"><PageWord id="copy.26cb736a320d7521.1">Time (Central)</PageWord><TimeInput12  value={time} onChange={e=>setTime(e.target.value)}/></label><label data-design-block="copy.9ba5b99037a69a46.4"><PageWord id="copy.6430c48d1a9bfcd3.1">Party size</PageWord><PartySizeInput type="number" min={1} max={500} step={1} value={size} onChange={e=>setSize(e.target.value)}/></label></div><ReservationDateBlocks location={location} day={date}/><label data-design-block="copy.9ba5b99037a69a46.5"><PageWord id="copy.e3da614ac34e19ac.1">Phone (required)</PageWord><input required type="tel" maxLength={100} value={phone} onChange={e=>setPhone(e.target.value)}/></label><label data-design-block="copy.9ba5b99037a69a46.6"><PageWord id="copy.09c1a4e0726959cf.1">Email (optional)</PageWord><input type="email" maxLength={250} value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Seating preference<select value={seating} onChange={e=>{const next=seatingOptions.find(([key])=>key===e.target.value);if(next){setSeating(next[0]);setRoom('');setChosenTables([]);setSuggestions([])}}}>{seatingOptions.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><label>Room (optional)<select value={room} onChange={e=>setRoom(e.target.value)}><option value="">No room preference</option>{rooms.map(name=><option key={name}>{name}</option>)}</select></label><label data-design-block="copy.9ba5b99037a69a46.8"><PageWord id="copy.436ad936e7048683.1">Occasion</PageWord><PageInput designId="copy.616c4b68057ff8fe.1" maxLength={500} value={occasion} onChange={e=>setOccasion(e.target.value)} placeholder="Birthday, anniversary, celebration…"/></label><label data-design-block="copy.9ba5b99037a69a46.9"><PageWord id="copy.6b9a628b60270079.1">Guest requests and notes</PageWord><textarea rows={4} maxLength={4000} value={notes} onChange={e=>setNotes(e.target.value)}/></label><label data-design-block="copy.c1d7336d1d0e91e2.1" className="manual-reservation-check"><input type="checkbox" checked={birthday} onChange={e=>setBirthday(e.target.checked)}/><PageWord id="copy.50a349d4e908d518.1">Birthday</PageWord></label><label data-design-block="copy.c1d7336d1d0e91e2.2" className="manual-reservation-check"><input type="checkbox" checked={vip} onChange={e=>setVip(e.target.checked)}/><PageWord id="copy.54830e8796231b2f.1">VIP</PageWord></label></fieldset><TableMapChoice location={location} selected={chosenTables} onChange={setChosenTables} disabled={busy}/><BookingDayPreview preferRoom seating={seating} tableIds={chosenTables} location={location} day={date} party={Number(size)} room={room} time={time} onTime={value=>{setTime(value);setError('')}}/>{error&&<p data-design-block="copy.49455bde5a834135.1" role="alert">{error}</p>}{suggestions.length>0&&<div aria-label="Nearest available arrivals">{suggestions.map(s=><button type="button" key={s.time} onClick={()=>{setTime(s.time);setSuggestions([]);setError('')}}>{s.label}</button>)}<p>Choose a time, then review and save again.</p></div>}<div data-design-block="copy.543398609e0ab813.1" className="feed-actions"><button data-design-block="copy.4a777105f0e82424.1" type="submit" className="primary-button" disabled={busy||externalEditorState?.busy||externalEditorState?.dirty||!phone.trim()}>{busy?<PageWord id="copy.6606fe507d901664.1">{"Saving…"}</PageWord>:<PageWord id="copy.9c160d022e679def.1">{"Review availability & save"}</PageWord>}</button><button data-design-block="copy.8f525fecd1701650.1" type="button" disabled={busy} onClick={close}><PageWord id="copy.10eb4afd90424760.1">Cancel</PageWord></button></div>{overrideAllowed&&<fieldset disabled={busy}><legend>Capacity override</legend><label><input type="checkbox" checked={override} onChange={e=>setOverride(e.target.checked)}/>Override capacity and save with tables pending</label>{override&&<label>Required reason<textarea minLength={10} maxLength={1000} value={overrideReason} onChange={e=>setOverrideReason(e.target.value)}/></label>}<p>This does not assign occupied tables, waive house rules or send a guest message. Use the save button to review the override.</p></fieldset>}</form></div>
 return <>
  {floating
   ? <FloorFloatingPanel title="Add reservation" open onClose={close}>{content}</FloorFloatingPanel>
   : createPortal(<div className="manual-reservation-backdrop">{content}</div>, document.body)}
  {canOpenInquiry && inquiryDate !== null && <TaskDialog
   title="Add Inquiry" busy={inquiryEditor.busy} onClose={closeInquiry}>
   <Suspense fallback={<p role="status">Loading inquiry form…</p>}>
    <ReservationInquiryPage initialDate={inquiryDate} initialLocationId={location}
     onEditorState={setInquiryEditor} />
   </Suspense>
  </TaskDialog>}
 </>
}

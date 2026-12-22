import {LargePartyFollowUp} from './LargePartyFollowUp'
import { InquiryArrivalOffer } from './InquiryArrivalOffer'
import {watchReservations} from '../lib/reservationRefresh'
import {inquiryDetailLabel,inquiryDetailValue,inquiryFollowupStatuses,normalizeInquiryStatus} from '../lib/inquiryDisplay'
import {useEffect,useId,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {useAppAccess} from './AppAccess'
import {TaskDialog} from './TaskDialog'
import {InquiryReservationDialog} from './InquiryReservationDialog'
import {InquiryTagBadges} from './InquiryTags'
import {supabase} from '../lib/supabase'
import {inquiryNeedsAction,inquiryQueue} from '../lib/inquiryQueue'
import {requestStudio,studioInquiry,hostInquiry,inquiryKey,saveInquiryFollowup,type ManagementInquiry} from '../lib/reservationManagement'
import { InquiryDayOverview } from './ReservationDayOverview'
export function ReservationDayInquiries({location,day,onConfirmation,onChanged}:{location:string;day:string;onConfirmation:(id:string,name:string,date:string)=>void;onChanged:()=>void}){
 const [expanded,setExpanded]=useState(true)
 const panelId=useId()
 const access=useAppAccess(),allowed=access.can('guests','inbox')
 const [rows,setRows]=useState<ManagementInquiry[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0),[last,setLast]=useState(''),[notice,setNotice]=useState(''),[newCount,setNewCount]=useState(0)
 const [selected,setSelected]=useState<ManagementInquiry|null>(null),[convert,setConvert]=useState<ManagementInquiry|null>(null),[reply,setReply]=useState(false)
 const [savingStatus,setSavingStatus]=useState<string|null>(null),[saveError,setSaveError]=useState('')
 const [draftStatus,setDraftStatus]=useState('')
 const statusLock=useRef(false)
 const known=useRef<Set<string>|null>(null),seq=useRef(0),reviewing=useRef(false)
 reviewing.current=!!selected||!!convert||!!savingStatus
 useEffect(()=>{known.current=null;setRows([]);setLast('');setNewCount(0);setNotice('');setSaveError('');setSelected(null);setConvert(null)},[location,day])
 useEffect(()=>{if(!allowed||!location)return;let active=true,running=false;const refresh=async()=>{if(running||document.visibilityState==='hidden')return;running=true;const ticket=++seq.current;setLoading(true)
  let timer:ReturnType<typeof setTimeout>|undefined
  try{
  const signal=AbortSignal.timeout(20000)
  const results=await Promise.race([
   Promise.allSettled([requestStudio(location,undefined,signal),
    supabase.rpc('inquiry_combined_host_load',{p_location_id:location}).abortSignal(signal),
    supabase.rpc('inquiry_reservation_links',{p_location_id:location}).abortSignal(signal),
    supabase.rpc('inquiry_archive_list',{p_location_id:location}).abortSignal(signal)]),
   new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Inquiry refresh timed out. Try Refresh inquiries.')),22000)}),
  ])
  if(!active||ticket!==seq.current)return;
  const problems=results.flatMap((r,i)=>r.status==='rejected'?[['Guest inbox','Host inbox','Linked bookings','Archive'][i]+': '+String(r.reason?.message??r.reason)]:i>0&&(r.value as any).error?[String((r.value as any).error.message)]:[])
  if(problems.length)throw Error(problems.join(' · '))
  const values=results.map(r=>r.status==='fulfilled'?r.value:null) as any[]
  const linked=new Set((values[2].data??[]).map((r:any)=>r.source+':'+r.inquiry_id)),hidden=new Set((values[3].data??[]).map((r:any)=>r.source+':'+r.inquiry_id))
  const pending:ManagementInquiry[]=[...values[0].inquiries.map(studioInquiry),...(values[1].data??[]).map(hostInquiry)].filter(r=>r.date===day&&inquiryNeedsAction(r)&&!linked.has(inquiryKey(r))&&!hidden.has(inquiryKey(r)))
  const next=inquiryQueue(pending,'All','','open','all',day)
  if(known.current){const added=next.filter(r=>!known.current!.has(inquiryKey(r))).length;if(added)setNewCount(n=>n+added)}
  known.current=new Set(next.map(inquiryKey));setRows(next);setLast(new Date().toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour12:true}));setError('')
 }catch(e){if(active&&ticket===seq.current)setError(String((e as Error).message??e))}finally{clearTimeout(timer);running=false;if(active&&ticket===seq.current)setLoading(false)}};void refresh();const stop=watchReservations(location,()=>{if(!reviewing.current)void refresh()});return()=>{active=false;seq.current++;stop()}},[location,day,allowed,revision])
 async function updateStatus(row:ManagementInquiry,status:string){
  if(statusLock.current||error||status===normalizeInquiryStatus(row.status))return
  const key=inquiryKey(row)
  const latest=rows.find(item=>inquiryKey(item)===key)
  if(!latest){setSaveError('This inquiry is no longer pending. Refresh the inquiry list.');return}
  statusLock.current=true;setSavingStatus(key);setSaveError('');setNotice('')
  try{
   await saveInquiryFollowup(location,latest,status)
   seq.current++
   setRows(current=>current.flatMap(item=>inquiryKey(item)!==key?[item]:inquiryNeedsAction({...item,status})?[{...item,status}]:[]))
   setSelected(current=>current&&inquiryKey(current)===key?(inquiryNeedsAction({...current,status})?{...latest,status}:null):current)
   setDraftStatus('')
   setNotice(row.name+' · '+status)
   setRevision(value=>value+1)
  }catch(error){
   setSaveError(String((error as Error).message??error))
  }finally{
   statusLock.current=false;setSavingStatus(null)
  }
 }
 function open(row:ManagementInquiry){
  setSelected(row);setDraftStatus('');setSaveError('');setNotice('');setReply(false);setNewCount(0)
 }
 const modalRow=selected&&rows.find(row=>inquiryKey(row)===inquiryKey(selected))
 const modalStatus=normalizeInquiryStatus(modalRow?.status??selected?.status??'New')
 const modalBlocked=!!error||loading||!!savingStatus||!modalRow
 if(!allowed)return <p>Inquiry access is restricted for your account.</p>
 return <section className={'reservation-hub-inquiries'+(rows.length?' has-pending':'')} aria-label="Pending inquiries for selected day"><div className="reservation-hub-heading"><h2>{rows.length?'⚠ Action needed':'Inquiries'} · {day}</h2><div className="reservation-hub-controls">{expanded&&<button type="button" disabled={loading} onClick={()=>setRevision(n=>n+1)}>Refresh inquiries</button>}<button type="button" aria-expanded={expanded} aria-controls={panelId} onClick={()=>setExpanded(value=>!value)}>{expanded?'Minimize inquiries':'Expand inquiries'+(rows.length?' ('+rows.length+' pending)':'')}</button></div></div>{newCount>0&&<p role="alert">URGENT: {newCount} new {newCount===1?'inquiry has':'inquiries have'} arrived for this day. Review availability and reply.</p>}<div id={panelId} hidden={!expanded}>{rows.length>0&&<p role="status"><strong>{rows.length} pending requests</strong> · Oldest received first. Review → add booking & prepare confirmation, or reply that the requested time is unavailable.</p>}{error&&<p role="alert">Inquiry refresh failed: {error}. Previous records may be incomplete; refresh before acting.</p>}{loading&&!last&&<p role="status">Checking guest and host inquiries…</p>}{!rows.length&&!loading&&!error&&<p>No pending inquiries for this day in the loaded inbox.</p>}<div className="reservation-hub-inquiry-list">{rows.map(row=><article key={inquiryKey(row)} className="reservation-hub-card"><div className="reservation-hub-heading"><strong>{row.name}</strong><strong>{row.guests??'?'} guests</strong></div><p>{row.source} · {row.status} · Received {new Date(row.received).toLocaleString('en-US',{timeZone:'America/Chicago',hour12:true})}</p><InquiryTagBadges notes={row.notes}/><label>Inquiry status<select aria-label={'Inquiry status for '+row.name} value={normalizeInquiryStatus(row.status)} disabled={!!error||loading||!!savingStatus} onChange={event=>void updateStatus(row,event.target.value)}>{[...new Set([...inquiryFollowupStatuses,normalizeInquiryStatus(row.status)])].map(status=><option key={status}>{status}</option>)}</select></label><button type="button" disabled={!!error} onClick={()=>open(row)}>Review inquiry & day’s bookings</button></article>)}</div>{last&&<small>Last checked {last} CT · Refreshes every 30 seconds while visible. Each inbox source supplies its latest 2,000 requests. <Link to="/inquiry-inbox">All inquiries</Link></small>}{savingStatus&&<p role="status">Saving inquiry status…</p>}{saveError&&<p role="alert">Inquiry status could not be saved. {saveError}</p>}{notice&&<p role="status">{notice}</p>}</div>
 {selected&&!convert&&<TaskDialog title="Review inquiry" busy={!!savingStatus} onClose={()=>setSelected(null)}><div className="reservation-hub"><h2>{selected.name} · {selected.guests} guests</h2><p>{selected.date} · {selected.phone||'No phone'} · {selected.email||'No email'}</p>
 <form className="reservation-hub-controls" onSubmit={event=>{event.preventDefault();if(modalRow&&!modalBlocked&&draftStatus)void updateStatus(modalRow,draftStatus)}}>
  <label>Inquiry status<select value={draftStatus||modalStatus} disabled={modalBlocked} onChange={event=>{setDraftStatus(event.target.value);setSaveError('');setNotice('')}}>
   {[...new Set([...inquiryFollowupStatuses,modalStatus,draftStatus])].filter(Boolean).map(status=><option key={status}>{status}</option>)}
  </select></label>
  <button type="submit" disabled={modalBlocked||!draftStatus||draftStatus===modalStatus}>{savingStatus?'Saving…':'Save status'}</button>
 </form>
 {saveError&&<p role="alert">Inquiry status could not be saved. {saveError}</p>}
 {notice&&<p role="status">Status saved · {modalStatus}</p>}
 {!modalRow&&!loading&&<p role="status">This inquiry is no longer pending.</p>}
 <dl>{Object.entries(selected.details).filter(([,v])=>!!v).map(([k,v])=><div key={k}><dt>{inquiryDetailLabel(k)}</dt><dd>{inquiryDetailValue(k,v)}</dd></div>)}</dl><p style={{whiteSpace:'pre-wrap'}}>{selected.notes}</p><LargePartyFollowUp key={inquiryKey(selected)} inquiry={selected}/><InquiryDayOverview key={inquiryKey(selected)} location={location} inquiry={selected}/><div className="reservation-hub-controls"><button type="button" disabled={modalBlocked} onClick={()=>{if(modalRow)setConvert(modalRow)}}>Review & add → confirmation</button><button type="button" disabled={modalBlocked} onClick={()=>setReply(true)}>Requested time unavailable · guest options</button></div>{reply&&<section><InquiryArrivalOffer key={inquiryKey(selected)} location={location} inquiry={selected}/></section>}</div></TaskDialog>}
 {convert&&<InquiryReservationDialog location={location} inquiry={convert} onClose={()=>setConvert(null)} onSaved={()=>{setRevision(n=>n+1);onChanged()}} onReservationSaved={r=>{const row=convert;setConvert(null);setSelected(null);onConfirmation(r.reservation_id,row.name,r.reservation_date)}}/>}
 </section>
}

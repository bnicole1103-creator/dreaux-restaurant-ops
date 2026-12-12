import { estimateWalkinWait } from '../lib/walkinWait'
import type { CapacityData } from '../lib/reservationCapacity'
import {PartySizeInput} from './PartySizeInput'
// page-designer-instrumented
import { PageWord, PageOption } from "./PageDesign"
import { ScreenText } from "./ScreenText"
import { useCallback, useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { supabase } from '../lib/supabase'
import {messageComposerUrl,messageRecipient} from '../lib/messageComposer'
import { serviceDay } from '../lib/serviceDay'
import './WalkinsTeam.css'
export type Walkin={canReplan?:boolean;id:string;guest_name:string;email:string;phone:string;party_size:number;status:'waiting'|'seated'|'left';created_at:string;version:number;mailing_opt_in:boolean;consent_at:string|null}
type OfferState={expires_at:string|null;response:'confirmed'|'canceled'|null}
type TextDraft={id:string;token:string;phone:string;message:string}
const holdClock=(value:string)=>new Date(value).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',second:'2-digit'})
type List={key:string|null;enabled:boolean;can_manage:boolean;can_export:boolean;rows:Walkin[]}
export function WalkinPanel({locationId,refreshKey,onSeat}:{locationId:string;refreshKey:number;onSeat:(row:Walkin)=>void}){
 const [data,setData]=useState<List|null>(null),[day,setDay]=useState(serviceDay),[filter,setFilter]=useState('waiting'),[error,setError]=useState(''),[busy,setBusy]=useState(false),[qr,setQr]=useState('')
 const [showList,setShowList]=useState(false),[showAdd,setShowAdd]=useState(false),[name,setName]=useState(''),[email,setEmail]=useState(''),[phone,setPhone]=useState(''),[party,setParty]=useState('2'),[opt,setOpt]=useState(false)
 const [offers,setOffers]=useState<Record<string,OfferState>>({})
 const [offerStatusUnavailable,setOfferStatusUnavailable]=useState(false)
 const [draft,setDraft]=useState<TextDraft|null>(null),[offerError,setOfferError]=useState(''),[copyNotice,setCopyNotice]=useState('')
 const listDialog=useRef<HTMLDialogElement>(null),manualRequest=useRef('')
 const [qrError,setQrError]=useState('')
 const [showQr,setShowQr]=useState(false),dialog=useRef<HTMLDialogElement>(null),saving=useRef(false),seq=useRef(0)
 const load=useCallback(async(targetDay=day)=>{
  if(!locationId)return
  const generation=++seq.current
  const r=await supabase.rpc('staff_walkin_list',{p_location_id:locationId,p_day:targetDay})
  if(generation!==seq.current)return
  if(r.error){setError(r.error.message);return}
  setData(r.data);setError('')
  if(!r.data){setOffers({});setOfferStatusUnavailable(false);return}
  const result=await supabase.rpc('walkin_table_offer_states',{p_location_id:locationId,p_day:targetDay})
  if(generation!==seq.current)return
  setOfferStatusUnavailable(!!result.error)
  setOffers(result.data??{})
 },[locationId,day])
 const [waits,setWaits]=useState<Map<string,string>|null>(null)
 const [waitError,setWaitError]=useState('')
 useEffect(()=>{
  if(!showList || !locationId || day!==serviceDay()) return
  let active=true
  let loading=false
  async function refreshWaits(){
   if(loading)return
   loading=true
   try {
    const result=await supabase.rpc('walkin_wait_snapshot',{p_location_id:locationId,p_day:day})
    if(result.error)throw result.error
    if(!active)return
    const queue=(data?.rows??[]).filter(row=>row.status==='waiting'&&offers[row.id]?.response!=='canceled')
    setWaits(result.data?estimateWalkinWait(result.data as CapacityData,queue):null)
    setWaitError(result.data?'':'Open today’s shift and confirm service hours to estimate waits.')
   } catch {
    if(active){setWaits(null);setWaitError('Wait estimate unavailable. Check the floor before quoting.')}
   } finally {loading=false}
  }
  void refreshWaits()
  return()=>{active=false}
 },[showList,locationId,day,data,offers])
 async function prepareText(row:Walkin){
  if(saving.current||!messageRecipient(row.phone))return
  saving.current=true;setBusy(true);setOfferError('');setCopyNotice('')
  try{
   const r=await supabase.rpc('walkin_table_offer_prepare',{p_location_id:locationId,p_id:row.id,p_version:row.version})
   if(r.error)throw r.error
   const link=new URL('/walk-in-table-ready','https://justinis-nola.vercel.app')
   link.hash=new URLSearchParams({token:r.data}).toString()
   setDraft({id:row.id,token:r.data,phone:row.phone,message:'JusTini’s: Your table is ready! We’ll hold it for 5 minutes. Tap to confirm or cancel: '+link.toString()})
  }catch(e){setOfferError(String((e as Error).message??e))}
  finally{saving.current=false;setBusy(false)}
 }
 async function startHold(){
  if(!draft||saving.current)return
  saving.current=true;setBusy(true);setOfferError('')
  try{
   const r=await supabase.rpc('walkin_table_offer_start',{p_location_id:locationId,p_token:draft.token})
   if(r.error)throw r.error
   setOffers(current=>({...current,[draft.id]:{expires_at:r.data,response:current[draft.id]?.response??null}}))
   setCopyNotice('Hold ends at '+holdClock(r.data)+' Central.')
  }catch(e){setOfferError(String((e as Error).message??e))}
  finally{saving.current=false;setBusy(false)}
 }
 useEffect(()=>{void load();const timer=window.setInterval(()=>{if(!document.hidden)void load()},10000);const focus=()=>void load();window.addEventListener('focus',focus);return()=>{seq.current++;clearInterval(timer);window.removeEventListener('focus',focus)}},[load,refreshKey])
 const url=data?.key?`https://justinis-nola.vercel.app/walk-in/${data.key}`:''
 useEffect(()=>{let active=true;setQr('');setQrError('');if(url)void QRCode.toDataURL(url,{width:900,margin:4,errorCorrectionLevel:'M'}).then(value=>{if(active)setQr(value)}).catch(e=>{if(active)setQrError('The QR image could not be generated. Use the guest form link below.')});return()=>{active=false}},[url])
 useEffect(()=>{if(showQr)dialog.current?.showModal();else dialog.current?.close()},[showQr])
 useEffect(()=>{if(showList)listDialog.current?.showModal();else listDialog.current?.close()},[showList])
 async function addGuest(e:React.FormEvent){e.preventDefault();if(saving.current)return;saving.current=true;setBusy(true);setError('');try{manualRequest.current ||= crypto.randomUUID();const r=await supabase.rpc('walkin_add_guest',{p_location_id:locationId,p_request_id:manualRequest.current,p_name:name,p_email:email.trim(),p_phone:phone,p_party:Number(party),p_opt_in:opt&&!!email.trim()});if(r.error)throw r.error;manualRequest.current='';setName('');setEmail('');setPhone('');setParty('2');setOpt(false);setShowAdd(false);setDay(serviceDay());setFilter('waiting');await load(serviceDay())}catch(e){setError(String((e as {message?:string}).message??e))}finally{saving.current=false;setBusy(false)}}
 async function status(row:Walkin,next:string){if(saving.current)return;if(next==='left'&&!window.confirm('Remove this guest from the waiting list? Their check-in stays in history.'))return;saving.current=true;setBusy(true);setError('');try{const r=await supabase.rpc('walkin_status',{p_location_id:locationId,p_id:row.id,p_version:row.version,p_status:next});if(r.error)throw r.error;await load()}catch(e){setError(String((e as {message?:string}).message??e))}finally{saving.current=false;setBusy(false)}}
 function print(){const w=window.open('','_blank');if(!w){setError('Allow the print window to open, then try again.');return}w.document.title='JusTini’s Walk-in Check-in';const h=w.document.createElement('h1');h.textContent='Welcome to JusTini’s';const p=w.document.createElement('p');p.textContent='Scan to check in with our host — whether there’s a wait or not.';const image=w.document.createElement('img');image.src=qr;image.alt='Walk-in check-in QR code';image.style.width='min(80vw,450px)';const link=w.document.createElement('p');link.textContent=url;link.style.overflowWrap='anywhere';w.document.body.style.cssText='font-family:Arial;text-align:center;padding:32px;color:#422c21';w.document.body.append(h,p,image,link);image.onload=()=>{w.focus();w.print()}}
 function exportCsv(){const rows=data?.rows.filter(r=>r.mailing_opt_in)??[];const cell=(s:string)=>'"'+(/^[=+@\-\t\r]/.test(s)?"'":'')+s.replace(/"/g,'""')+'"';const csv=['Name,Email,Consent timestamp',...rows.map(r=>[r.guest_name,r.email,r.consent_at??''].map(cell).join(','))].join('\r\n');const object=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=object;a.download=`justinis-mailing-opt-ins-${day}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(object),1000)}
 const canAdd=!!locationId&&data?.can_manage
 const draftUrl=draft?messageComposerUrl(draft.phone,draft.message,/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)):null
 const visibleRows=data?.rows??[]
 const draftRow=visibleRows.find(row=>row.id===draft?.id)
 const draftOffer=draft?offers[draft.id]:undefined
 const rows=visibleRows.filter(row=>{
  if(filter==='all'||row.status===filter)return true
  const offer=offers[row.id]
  return filter==='waiting'&&row.status==='left'&&offer?.response==='canceled'
   && !!offer.expires_at&&Date.parse(offer.expires_at)>Date.now()
 })
 return <><button data-design-block="copy.2534b1910467cb1f.1" type="button" className="wt-walkins-button" aria-haspopup="dialog" onClick={()=>setShowList(true)}><ScreenText id="WalkinPanel.e7304ba9b71908cb">Walk-ins</ScreenText>{data?.rows.some(r=>r.status==='waiting')?` (${data.rows.filter(r=>r.status==='waiting').length})`:<PageWord id="copy.0bd8cc6928abdff7.1">{""}</PageWord>}</button><button type="button" className="wt-walkins-button" aria-haspopup="dialog" onClick={()=>{
  setShowQr(true)
  void load()
 }}>Walk-in QR code</button><dialog ref={listDialog} className="wt-dialog" aria-labelledby="walkin-list-title" onCancel={e=>{if(busy)e.preventDefault();else setShowList(false)}} onClose={()=>{setShowList(false);setDraft(null);setCopyNotice('')}}><button data-design-block="copy.cdb7aac22f3a91cf.1" className="wt-close" type="button" disabled={busy} aria-label="Close walk-ins" onClick={()=>setShowList(false)}><PageWord id="copy.d8ff82b32fa5824d.1">×</PageWord></button><h2 data-design-block="copy.3bc643d2440b287f.1" id="walkin-list-title"><ScreenText id="WalkinPanel.76d2b1144ce625d4">Walk-ins</ScreenText></h2>{canAdd&&<button data-design-block="copy.2dca52c39b975a8b.1" type="button" disabled={busy} className="primary-button" onClick={()=>setShowAdd(v=>!v)}>{showAdd?<PageWord id="copy.1fee96e38bdbf29a.1">{"Cancel adding guest"}</PageWord>:<PageWord id="copy.d56a2cf2de94a888.1">{"+ Add guest"}</PageWord>}</button>}{showAdd&&canAdd&&<form data-design-block="copy.bef523d1d4cff95a.1" className="wt-card" onSubmit={addGuest}><h3 data-design-block="copy.17868e1efc1b221a.1"><ScreenText id="WalkinPanel.b381c8d56c81928d">Add walk-in guest</ScreenText></h3><fieldset data-design-block="copy.6482e3d7244f1782.1" disabled={busy}><label data-design-block="copy.55195bc8f65c1547.1"><ScreenText id="WalkinPanel.9d88b89c128fce01">Name</ScreenText><input required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label><label data-design-block="copy.55195bc8f65c1547.2"><ScreenText id="WalkinPanel.38a185987af920e3">Party size</ScreenText><PartySizeInput required type="number" min={1} max={100} step={1} inputMode="numeric" value={party} onChange={e=>setParty(e.target.value)}/></label><label data-design-block="copy.55195bc8f65c1547.3"><ScreenText id="WalkinPanel.2c4dd2ecd402a88d">Email · optional</ScreenText><input type="email" maxLength={320} value={email} onChange={e=>{setEmail(e.target.value);if(!e.target.value.trim())setOpt(false)}}/></label><label data-design-block="copy.55195bc8f65c1547.4"><ScreenText id="WalkinPanel.24befdf57e906205">Phone · optional</ScreenText><input type="tel" maxLength={40} value={phone} onChange={e=>setPhone(e.target.value)}/></label><label data-design-block="copy.1c8421596c734eec.1" className="wt-checkbox"><input type="checkbox" disabled={!email.trim()} checked={opt&&!!email.trim()} onChange={e=>setOpt(e.target.checked)}/><ScreenText id="WalkinPanel.d54a079e91fa3c15">Guest agreed to receive news, events and offers by email.</ScreenText></label><button data-design-block="copy.44209fbe970b7fab.1" type="submit" className="primary-button">{busy?<PageWord id="copy.50fb6713699c53d0.1">{"Adding…"}</PageWord>:<PageWord id="copy.ae2213e416f515d0.1">{"Add guest"}</PageWord>}</button></fieldset></form>}<div data-design-block="copy.3519ea4495997ef5.1" className="wt-actions"><label data-design-block="copy.55195bc8f65c1547.5"><ScreenText id="WalkinPanel.06254fc3aa0cb235">Date</ScreenText><input type="date" value={day} onChange={e=>{setDraft(null);setOffers({});setDay(e.target.value)}}/></label><label data-design-block="copy.55195bc8f65c1547.6"><ScreenText id="WalkinPanel.a5e44767d71f4b62">Show</ScreenText><select value={filter} onChange={e=>setFilter(e.target.value)}><PageOption designId="copy.63b8cac78eabd0c7.1" value="waiting"><ScreenText plain id="WalkinPanel.2e527b0f5d385d66">Waiting</ScreenText></PageOption><PageOption designId="copy.74f9f841578cc2d1.1" value="seated"><ScreenText plain id="WalkinPanel.c21ce3d94d48438d">Seated</ScreenText></PageOption><PageOption designId="copy.a347189a290467cf.1" value="left"><ScreenText plain id="WalkinPanel.151c0cd5fd23b856">Left</ScreenText></PageOption><PageOption designId="copy.a40d82880601a42d.1" value="all"><ScreenText plain id="WalkinPanel.7165ffb2f752f895">All check-ins</ScreenText></PageOption></select></label><button data-design-block="copy.1ea697d4af599a3b.1" type="button" onClick={()=>void load()}><ScreenText id="WalkinPanel.75c351d6508abb92">Refresh</ScreenText></button>{data?.can_export&&<button data-design-block="copy.6725057635d0507a.1" type="button" onClick={exportCsv}><ScreenText id="WalkinPanel.fe240c1746d3e8c9">Export mailing opt-ins</ScreenText></button>}</div><p data-design-block="copy.b539e367fd4824bf.1" className="muted"><ScreenText id="WalkinPanel.e66f8f5058de7e75">Updates every 10 seconds. Check-ins stay in history after the 4 AM rollover.</ScreenText></p>{error&&<p data-design-block="copy.69661dee2e00fae0.1" role="alert">{error}</p>}{offerStatusUnavailable&&<p role="status">Table-ready responses are unavailable. Refresh to try again.</p>}{offerError&&<p role="alert">{offerError}</p>}{draft&&draftRow?.status==='waiting'&&<section className="wt-card" aria-label="Table-ready text">
 <h3>Table-ready text · {draftRow.guest_name}</h3>
 <textarea aria-label="Text message" readOnly value={draft.message} rows={4}/>
 <div className="wt-actions">
  {draftUrl&&<a href={draftUrl}>Open in Messages</a>}
  <button type="button" onClick={()=>void navigator.clipboard.writeText(draft.message).then(()=>setCopyNotice('Text copied.')).catch(()=>setCopyNotice('Select and copy the message above.'))}>Copy text</button>
  {!draftOffer?.expires_at&&<button type="button" disabled={busy} onClick={()=>void startHold()}>Mark sent & start 5-minute hold</button>}
  <button type="button" onClick={()=>setDraft(null)}>Close text</button>
 </div>
 <p>Send the text, then start the hold. Keep the table open until the deadline or until the guest cancels.</p>
 {copyNotice&&<p role="status">{copyNotice}</p>}
 </section>}{rows.map(r=><article data-design-block="copy.5ea7b53fd8a9dc6c.1" className="wt-row" key={r.id}><strong>{r.guest_name}<ScreenText id="WalkinPanel.9ac3b40e1267c897"> · party of </ScreenText>{r.party_size}</strong><span>{r.status}<PageWord id="copy.781030760796acf9.1">· </PageWord>{new Date(r.created_at).toLocaleTimeString('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',hour12:true})}</span>{offers[r.id]?.response==='canceled'?<strong>Guest canceled</strong>:offers[r.id]?.expires_at&&r.status==='waiting'&&<strong>
 {Date.parse(offers[r.id].expires_at!)<=Date.now()?'Hold expired':(offers[r.id].response==='confirmed'?'Guest confirmed':'Table-ready text sent')+' · hold until '+holdClock(offers[r.id].expires_at!)}
 </strong>}{r.status==='waiting'&&day===serviceDay()&&<details><summary>{waits?.get(r.id)??(waitError?'Wait estimate unavailable':'Estimating wait…')}</summary><p>{waitError||'Staff estimate based on party size, the current floor, reservations, and earlier check-ins. Confirm the floor is up to date before quoting.'}</p></details>}<details><summary><ScreenText id="WalkinPanel.da92f44f6aaee6f3">Contact details</ScreenText></summary><p data-design-block="copy.3b4b83acffbb9472.1">{r.email}{r.phone&&<><PageWord id="copy.781030760796acf9.2">· </PageWord>{r.phone}</>}</p><small>{r.mailing_opt_in?<PageWord id="copy.4c1c0c01d79fdc9e.1">{"Mailing list opt-in"}</PageWord>:<PageWord id="copy.c64673af9a520685.1">{"No mailing list opt-in"}</PageWord>}</small></details>{r.status==='waiting'&&<button data-design-block="copy.7eea8f3a88cef639.1" type="button" disabled={busy} onClick={()=>{onSeat({...r,canReplan:data?.can_manage});setShowList(false)}}><ScreenText id="WalkinPanel.ead96cab5da387dc">Seat on floor</ScreenText></button>}{r.status==='waiting'&&day===serviceDay()&&!!messageRecipient(r.phone)&&<button type="button" disabled={busy} onClick={()=>void prepareText(r)}>Generate table-ready text</button>}{r.status==='waiting'&&<button data-design-block="copy.e64ba79287bb9a33.1" type="button" disabled={busy} onClick={()=>void status(r,'left')}><ScreenText id="WalkinPanel.7a9734921ef2fd30">Remove from waiting list</ScreenText></button>}{data?.can_manage&&r.status!=='waiting'&&<button data-design-block="copy.ec7860934fc511fb.1" type="button" disabled={busy} onClick={()=>void status(r,'waiting')}><ScreenText id="WalkinPanel.e8e12fd4b3ffc111">Return to waiting</ScreenText></button>}</article>)}{!rows.length&&<p data-design-block="copy.3b4b83acffbb9472.2"><ScreenText id="WalkinPanel.bbce9792dd1ba7d5">No </ScreenText>{filter==='all'?<PageWord id="copy.0bd8cc6928abdff7.2">{""}</PageWord>:filter+' '}<ScreenText id="WalkinPanel.b3bf990a063a7a2d">check-ins for this date.</ScreenText></p>}</dialog><dialog ref={dialog} className="wt-dialog" onCancel={()=>setShowQr(false)} onClose={()=>setShowQr(false)} aria-labelledby="walkin-qr-title"><button data-design-block="copy.df70ae8bef2de9b8.1" className="wt-close" type="button" aria-label="Close QR code" onClick={()=>setShowQr(false)}><PageWord id="copy.d8ff82b32fa5824d.2">×</PageWord></button><h2 data-design-block="copy.fde258b85ec90988.1" id="walkin-qr-title"><ScreenText id="WalkinPanel.5f1e7716d3f8669c">Walk-in check-in QR code</ScreenText></h2>{qr&&url&&<img src={qr} alt="Scan to check in" style={{width:'100%',maxWidth:350}}/>}
 {qrError&&<p role="alert">{qrError}</p>}
 {!url&&<p role={error?'alert':'status'}>{error?('Could not load the walk-in QR code. '+error):data?'Walk-in check-in is turned off for this location.':'Loading the walk-in QR code…'}</p>}
 {!url&&<button type="button" onClick={()=>void load()}>Retry loading QR code</button>}
 {url&&<><p data-design-block="copy.3b4b83acffbb9472.3"><a href={url} target="_blank" rel="noreferrer"><ScreenText id="WalkinPanel.29c6f74898f451a7">Open guest form</ScreenText></a></p><input aria-label="Guest form link" readOnly value={url} onFocus={e=>e.target.select()}/><button data-design-block="copy.7c3b7fb3fc687bb2.1" type="button" className="primary-button" disabled={!qr} onClick={print}><ScreenText id="WalkinPanel.c1b1c77ab1a758a3">Print QR sign</ScreenText></button></>}</dialog></>
}

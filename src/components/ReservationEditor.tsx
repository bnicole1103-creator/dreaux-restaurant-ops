import {selectedInquiryTags,setInquiryTags} from '../lib/inquiryTags'
import {time12} from '../lib/time12'
import {TimeInput12} from './TimeInput12'
import {ReservationDateBlocks} from './ReservationBlockNotice'
import {TableMapChoice} from './TableMapChoice'
import {PartySizeInput} from './PartySizeInput'
import {TaskDialog} from './TaskDialog'
import {notifyReservationsChanged} from '../lib/reservationSync'
import {PageWord} from './PageDesign'
import { useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { ScreenText } from './ScreenText'
import type { TeamMember } from '../lib/team'

type Reservation = {id:string;guest_name:string;reservation_date:string;reservation_time:string|null;phone:string|null;email:string|null;placement_locked?:boolean;party_size:number;table_id:string|null;table_ids?:string[];assigned_server_id:string|null;notes:string|null;edit_version:number}
export function ReservationEditor({reservation,locationId,tables,team,onSaved,onClose}:{reservation:Reservation;locationId:string;tables:{id:string;table_name:string}[];team:TeamMember[];onSaved:()=>void;onClose:()=>void}) {
  const timeControls = useRef<HTMLDivElement>(null)
  const [name,setName]=useState(reservation.guest_name)
  const [time,setTime]=useState(reservation.reservation_time??'')
  const [phone,setPhone]=useState(reservation.phone??'')
  const [email,setEmail]=useState(reservation.email??'')
  const [size,setSize]=useState(String(reservation.party_size))
  const [tableIds,setTableIds]=useState<string[]>(reservation.table_ids?.length?reservation.table_ids:(reservation.table_id?[reservation.table_id]:[]))
  const [server,setServer]=useState(reservation.assigned_server_id??'')
  const [notes,setNotes]=useState(reservation.notes??'')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const tags=selectedInquiryTags(notes)
  async function save(){
    if(notes.length>4000){setError('Shorten the notes before saving. Notes and icons together can be up to 4,000 characters.');return}
    setBusy(true);setError('')
    try {
      const result=await supabase.rpc('floor_edit_reservation',{
        p_location_id:locationId,
        p_id:reservation.id,
        p_version:reservation.edit_version,
        p_guest_name:name.trim(),
        p_time:time||null,
        p_phone:phone.trim()||null,
        p_email:email.trim()||null,
        p_party_size:Number(size),
        p_table_ids:tableIds,
        p_server_id:server||null,
        p_notes:notes
      })
      if(result.error)throw result.error
      notifyReservationsChanged();onSaved()
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  return <TaskDialog title="Edit reservation" busy={busy} onClose={onClose}>{reservation.reservation_date&&<ReservationDateBlocks location={locationId} day={reservation.reservation_date}/>}<p>You can edit an active reservation after its scheduled time. Saving does not send a guest message.</p><form onSubmit={e=>{e.preventDefault();void save()}}>
    <fieldset data-design-block="section.f8a0b20ec90bec1bfef5" disabled={busy}>
      <div ref={timeControls}>
        <strong>Arrival time (Central)</strong>
        <TimeInput12 aria-label="Arrival time (Central)" required={!!reservation.reservation_time}
          disabled={reservation.placement_locked} value={time} onChange={e=>setTime(e.target.value)}/>
      </div>
      <label>Guest name<input required maxLength={200} value={name} onChange={e=>setName(e.target.value)}/></label>
      {reservation.placement_locked&&<p>Unlock the placement to change its time or tables.</p>}
      <label>Phone<input type="tel" maxLength={100} value={phone} onChange={e=>setPhone(e.target.value)}/></label>
      <label>Email<input type="email" maxLength={250} value={email} onChange={e=>setEmail(e.target.value)}/></label>
      <label><ScreenText id="ReservationEditor.size">Party size (number of guests)</ScreenText><PartySizeInput required type="number" min={1} max={500} step={1} value={size} onChange={e=>setSize(e.target.value)}/></label>
      <details>
        <summary>Tables · {tableIds.map(id=>tables.find(t=>t.id===id)?.table_name).filter(Boolean).join(' + ') || 'Unassigned'}</summary>
        <fieldset disabled={reservation.placement_locked} data-design-block="section.e8efffeff8601455f9c9"><legend><PageWord id="sectioncopy.d9402e7947020969a019">{"Tables (select any number)"}</PageWord></legend><button type="button" onClick={()=>setTableIds([])}><PageWord id="sectioncopy.1b61200f7b799cb0fa2e">{"Clear tables"}</PageWord></button><TableMapChoice location={locationId} selected={tableIds} onChange={setTableIds} disabled={busy||reservation.placement_locked}/><div className="closeout-table-grid">{tables.map(t=><label key={t.id}><input type="checkbox" checked={tableIds.includes(t.id)} onChange={e=>setTableIds(ids=>e.target.checked?[...ids,t.id]:ids.filter(id=>id!==t.id))}/>{t.table_name}</label>)}</div></fieldset>
      </details>
      <label><ScreenText id="ReservationEditor.server">Server</ScreenText><select value={server} onChange={e=>setServer(e.target.value)}><option value="">Unassigned</option>{team.map(m=><option key={m.user_id} value={m.user_id}>{m.profile?.preferred_name||m.profile?.full_name||m.role}</option>)}</select></label>
      <fieldset>
        <legend>Celebration icons</legend>
        {['🎂 Birthday','🥂 Anniversary','🎉 Celebration'].map(tag=><label key={tag}>
          <input type="checkbox" checked={tags.includes(tag)} onChange={event=>{
            const checked=event.currentTarget.checked
            setNotes(current=>{
              const selected=selectedInquiryTags(current)
              return setInquiryTags(current,checked?[...selected,tag]:selected.filter(item=>item!==tag))
            })
          }}/>{tag}
        </label>)}
      </fieldset>
      <label><ScreenText id="ReservationEditor.notes">Notes and guest requests</ScreenText><textarea rows={3} maxLength={4000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
      <button type="button" disabled={reservation.placement_locked} onClick={()=>{
        timeControls.current?.scrollIntoView({block:'center'})
        timeControls.current?.querySelector('select')?.focus({preventScroll:true})
      }}>Change time · {time12(time)}</button>
      <button type="submit"><ScreenText id="ReservationEditor.save">Save changes</ScreenText></button>
      <button type="button" onClick={onClose}><ScreenText id="ReservationEditor.cancel">Cancel</ScreenText></button>
    </fieldset>
    {error&&<p role="alert">{error}</p>}
  </form></TaskDialog>
}

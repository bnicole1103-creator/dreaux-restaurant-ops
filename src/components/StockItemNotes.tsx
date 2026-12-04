import {StickyNote} from 'lucide-react'
import './StockBoard.css'

export type StockItemNote={id:number;note:string;actor_name:string;created_at:string}

export const stockStamp=(value:string)=>new Intl.DateTimeFormat('en-US',{
 timeZone:'America/Chicago',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true,
}).format(new Date(value))

export function StockItemNotes({name,notes}:{name:string;notes?:StockItemNote[]}){
 if(!notes?.length)return null
 return <details className="stock-item-notes">
  <summary aria-label={`Notes for ${name} (${notes.length})`} title={`Notes for ${name}`}>
   <StickyNote size={18} aria-hidden="true"/>
  </summary>
  <div className="stock-item-note-list">{notes.map(note=><div key={note.id}>
   <p>{note.note}</p>
   <small>{note.actor_name} · {stockStamp(note.created_at)}</small>
  </div>)}</div>
 </details>
}

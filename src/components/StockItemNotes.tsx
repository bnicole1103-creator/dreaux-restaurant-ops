import type {ReactNode} from 'react'
import './StockBoard.css'

export type StockItemNote={id:number;note:string;actor_name:string;created_at:string}

export const stockStamp=(value:string)=>new Intl.DateTimeFormat('en-US',{
 timeZone:'America/Chicago',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',hour12:true,
}).format(new Date(value))

export function StockItemNotes({children,notes}:{children:ReactNode;notes?:StockItemNote[]}){
 const attachedNotes=notes?.filter(({note})=>typeof note==='string'&&note.trim().length>0)
 if(!attachedNotes?.length)return <>{children}</>
 return <details className="stock-item-notes">
  <summary>
   <span className="stock-note-item-name">{children}</span>
   <span className="stock-note-toggle">
    <span className="stock-note-emoji" aria-hidden="true">📝</span>
    <span className="stock-note-open">Open note</span>
    <span className="stock-note-close">Close note</span>
   </span>
  </summary>
  <div className="stock-item-note-list">{attachedNotes.map(note=><div key={note.id}>
   <p>{note.note}</p>
   <small>{note.actor_name} · {stockStamp(note.created_at)}</small>
  </div>)}</div>
 </details>
}

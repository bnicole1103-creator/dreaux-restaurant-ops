import {PageWord} from './PageDesign'
import {useEffect,useId,useRef,type ReactNode} from 'react'
import '../pages/TaskWorkflow.css'
let openDialogs=0
let bodyOverflow=''
export function TaskDialog({title,children,onClose,busy=false}:{title:string;children:ReactNode;onClose:()=>void;busy?:boolean}){
 const ref=useRef<HTMLDialogElement>(null),id=useId()
 useEffect(()=>{
  const prior=document.activeElement as HTMLElement|null,dialog=ref.current
  dialog?.showModal()
  if(openDialogs++===0){bodyOverflow=document.body.style.overflow;document.body.style.overflow='hidden'}
  return()=>{
   dialog?.close()
   if(--openDialogs===0)document.body.style.overflow=bodyOverflow
   if(prior?.isConnected)prior.focus()
  }
 },[])
 return <dialog ref={ref} className="task-dialog" aria-labelledby={id} onCancel={e=>{e.preventDefault();if(!busy)onClose()}}><header data-design-block="section.ef15a8279b0cbb12585e"><h2 id={id}>{title}</h2><button type="button" disabled={busy} aria-label="Close task dialog" onClick={onClose}><PageWord id="sectioncopy.e90c05ada168ada1efbf">{"✕"}</PageWord></button></header><div className="task-dialog-body">{children}</div></dialog>
}

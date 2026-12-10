import {useEffect,useState,type RefObject} from 'react'
import './PullToRefresh.css'

const threshold=96
const blockedTarget='a,button,input,textarea,select,label,summary,[contenteditable]:not([contenteditable=false]),[draggable=true],canvas,svg,[data-no-pull-refresh]'

export function PullToRefresh({content,page,onRefresh}:{content:RefObject<HTMLElement>;page:string;onRefresh:()=>void}){
 const [message,setMessage]=useState('')
 useEffect(()=>{
  const main=content.current
  if(!main)return
  let start:{x:number;y:number}|undefined
  let armed=false
  let refreshing=false
  let clearMessage:number|undefined
  function reset(){
   start=undefined
   armed=false
   setMessage('')
  }
  function begin(event:TouchEvent){
   reset()
   const target=event.target
   if(refreshing||event.touches.length!==1||window.scrollY>1||!(target instanceof Element)||target.closest(blockedTarget)||document.querySelector('dialog[open],[aria-modal=true]'))return
   if(window.getSelection()?.toString())return
   for(let node:Element|null=target;node&&node!==main;node=node.parentElement){
    const {overflowY,overflowX,touchAction}=getComputedStyle(node)
    if(touchAction==='none'||(/auto|scroll/.test(overflowY)&&node.scrollHeight>node.clientHeight)||(/auto|scroll/.test(overflowX)&&node.scrollWidth>node.clientWidth))return
   }
   if((main?.scrollTop??0)>1)return
   clearTimeout(clearMessage)
   const touch=event.touches[0]
   start={x:touch.clientX,y:touch.clientY}
  }
  function move(event:TouchEvent){
   if(!start)return
   if(event.touches.length!==1||window.scrollY>1||(main?.scrollTop??0)>1){reset();return}
   const touch=event.touches[0]
   const distance=touch.clientY-start.y
   if(distance< -8||Math.abs(touch.clientX-start.x)>Math.max(12,distance)){reset();return}
   if(distance<10&&!armed)return
   if(event.cancelable)event.preventDefault()
   armed=distance>=threshold
   setMessage(armed?'Release to refresh':'Pull down to refresh')
  }
  function end(){
   const refresh=armed
   reset()
   if(!refresh)return
   if(!navigator.onLine){
    setMessage('Reconnect to refresh')
    clearMessage=window.setTimeout(reset,2500)
    return
   }
   if(main?.querySelector('form,textarea,[contenteditable=true]')&&!window.confirm('Refresh this page? Unsaved changes may be lost.'))return
   refreshing=true
   setMessage('Refreshing…')
   clearMessage=window.setTimeout(()=>{refreshing=false;reset()},2000)
   onRefresh()
  }
  reset()
  main.addEventListener('touchstart',begin,{passive:true})
  main.addEventListener('touchmove',move,{passive:false})
  main.addEventListener('touchend',end)
  main.addEventListener('touchcancel',reset)
  return()=>{
   clearTimeout(clearMessage)
   main.removeEventListener('touchstart',begin)
   main.removeEventListener('touchmove',move)
   main.removeEventListener('touchend',end)
   main.removeEventListener('touchcancel',reset)
  }
 },[content,page,onRefresh])
 return <div className="pull-to-refresh-status" role="status" hidden={!message}>{message}</div>
}

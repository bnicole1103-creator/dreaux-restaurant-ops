import {useEffect,useState} from 'react'

// Refresh from the saved roster in this tab and on other devices.
export function useMissionRefresh(location:string,day:string){
 const [revision,setRevision]=useState(0)
 useEffect(()=>{
  const refresh=()=>{if(document.visibilityState==='visible')setRevision(value=>value+1)}
  const rosterChanged=(event:Event)=>{
   const detail=(event as CustomEvent<{location:string;date:string}>).detail
   if(!detail||(detail.location===location&&detail.date===day))refresh()
  }
  const timer=setInterval(refresh,25000)
  window.addEventListener('focus',refresh)
  window.addEventListener('sales-targets-changed',refresh)
  window.addEventListener('crew-schedule-changed',rosterChanged)
  window.addEventListener('prepare-day-released',refresh)
  document.addEventListener('visibilitychange',refresh)
  return()=>{
   clearInterval(timer)
   window.removeEventListener('focus',refresh)
   window.removeEventListener('sales-targets-changed',refresh)
   window.removeEventListener('crew-schedule-changed',rosterChanged)
   window.removeEventListener('prepare-day-released',refresh)
   document.removeEventListener('visibilitychange',refresh)
  }
 },[location,day])
 return revision
}

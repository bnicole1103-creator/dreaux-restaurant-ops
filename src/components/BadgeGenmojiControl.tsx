import {useEffect,useRef,useState} from 'react'
import {prepareGenmoji,type GenmojiImage} from '../lib/genmoji'
import {ComposerSticker} from './ComposerSticker'

export function BadgeGenmojiControl({disabled,active,onChange,context='badge'}:{
 disabled:boolean;active:boolean;context?:'badge'|'notification';onChange:(image:GenmojiImage|undefined)=>void
}){
 const live=useRef(true),lock=useRef(false)
 const [loading,setLoading]=useState(false)
 const [status,setStatus]=useState('')
 useEffect(()=>{live.current=true;return()=>{live.current=false}},[])

 async function useImage(file:File){
  if(disabled||lock.current)return
  lock.current=true
  setLoading(true)
  setStatus('')
  try{
   const png=await prepareGenmoji(file)
   if(live.current){onChange(png);setStatus('Genmoji added to the '+context+' preview.')}
  }catch(error){
   if(live.current)setStatus((error as Error).message||'This Genmoji could not be read.')
  }finally{
   lock.current=false
   if(live.current)setLoading(false)
  }
 }

 return <ComposerSticker summary={active?'Change Genmoji icon':'Use a Genmoji icon'}
  disabled={disabled||loading} onImage={useImage}>
  <label>Choose a saved sticker<input type="file" accept="image/png,image/jpeg,image/webp"
   disabled={disabled||loading} onChange={event=>{
    const file=event.currentTarget.files?.[0]
    event.currentTarget.value=''
    if(file)void useImage(file)
   }}/></label>
  {active&&<button type="button" disabled={disabled||loading} onClick={()=>{onChange(undefined);setStatus('Standard '+context+' icon restored.')}}>
   Use standard icon
  </button>}
  {(loading||status)&&<p role="status">{loading?'Preparing Genmoji…':status}</p>}
 </ComposerSticker>
}

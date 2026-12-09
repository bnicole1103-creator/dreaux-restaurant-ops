import {forwardRef,useEffect,useRef,useState,type VideoHTMLAttributes} from 'react'

// Keep private video frames in memory only, never in persistent browser storage.
const covers=new Map<string,string>()
export const VideoWithCover=forwardRef<HTMLVideoElement,VideoHTMLAttributes<HTMLVideoElement>&{coverKey?:string}>(function VideoWithCover({coverKey,poster,src,...props},ref){
 const node=useRef<HTMLVideoElement|null>(null)
 const key=coverKey??src??''
 const [cover,setCover]=useState<{key:string;url:string}|null>(null)
 useEffect(()=>{
  const element=node.current
  if(!element||!src||poster)return
  const cached=covers.get(key)
  if(cached){setCover({key,url:cached});return}
  let stopped=false,started=false,probe:HTMLVideoElement|null=null,timer:ReturnType<typeof setTimeout>|undefined
  function cleanup(){if(timer)clearTimeout(timer);if(probe){probe.onloadedmetadata=null;probe.onloadeddata=null;probe.onseeked=null;probe.onerror=null;probe.removeAttribute('src');probe.load();probe=null}}
  function capture(){
   if(stopped||!probe||probe.readyState<2)return
   try{
    if(!probe.videoWidth||!probe.videoHeight)return
    const canvas=document.createElement('canvas'),scale=Math.min(1,640/probe.videoWidth)
    canvas.width=Math.round(probe.videoWidth*scale);canvas.height=Math.round(probe.videoHeight*scale)
    const context=canvas.getContext('2d');if(!context)return
    context.drawImage(probe,0,0,canvas.width,canvas.height)
    const url=canvas.toDataURL('image/jpeg',.8)
    if(covers.size>=40)covers.delete(covers.keys().next().value!)
    covers.set(key,url);setCover({key,url});cleanup()
   }catch{cleanup()}
  }
  function start(){
   if(started||stopped)return
   started=true;probe=document.createElement('video')
   probe.crossOrigin='anonymous';probe.muted=true;probe.playsInline=true;probe.preload='auto'
   probe.onloadedmetadata=()=>{if(probe)probe.currentTime=Number.isFinite(probe.duration)?Math.min(.1,probe.duration/2):.1}
   probe.onloadeddata=()=>{if(probe&&!probe.seeking)capture()}
   probe.onseeked=capture;probe.onerror=cleanup
   timer=setTimeout(cleanup,15000);probe.src=src!;probe.load()
  }
  const observer=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){observer?.disconnect();start()}},{rootMargin:'150px'})
  if(observer)observer.observe(element);else start()
  return()=>{stopped=true;observer?.disconnect();cleanup()}
 },[src,poster,key])
 return <video {...props} src={src} poster={poster||(cover?.key===key?cover.url:undefined)} ref={element=>{node.current=element;if(typeof ref==='function')ref(element);else if(ref)ref.current=element}}/>
})

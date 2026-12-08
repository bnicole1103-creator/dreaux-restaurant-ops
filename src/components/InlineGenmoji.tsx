import {forwardRef, useEffect, useLayoutEffect, useRef, useState, type CSSProperties} from 'react'
import {genmojiMarker as marker} from '../lib/inlineGenmojiText'
import {prepareGenmoji} from '../lib/genmoji'
import {supabase} from '../lib/supabase'
import {MediaLinkText} from './MediaLinkText'

type Asset = {name:string; path:string; kind:string}
const imageStyle: CSSProperties = {height:'1.3em',width:'1.3em',objectFit:'contain',verticalAlign:'middle'}
const localImage = /^(data:image\/(png|jpeg|webp);base64,|blob:)/
const assetName = (token:string) => 'genmoji-inline-' + token.slice(9,-1) + '.png'
export const isInlineGenmoji = (name:string) => /^genmoji-inline-[a-f0-9]{32}\.png$/.test(name)
export const unusedGenmoji = (name:string, body:string) =>
 isInlineGenmoji(name) && !body.includes('[genmoji:'+name.slice(15,-4)+']')
export const galleryAssets = <T extends Asset>(assets:T[]) =>
 assets.filter(asset => !isInlineGenmoji(asset.name))

function useImages(body:string, assets:Asset[], bucket:string) {
 const paths = [...new Set((body.match(marker) ?? []).map(token => assets.find(asset => asset.kind==='image' && asset.name===assetName(token))?.path).filter(Boolean))].join('|')
 const [urls,setUrls] = useState<Record<string,string>>({})
 useEffect(()=>{
  if(!paths)return
  let active=true
  async function load(){
   try {
    const {data}=await supabase.storage.from(bucket).createSignedUrls(paths.split('|'),900)
    if(active&&data)setUrls(Object.fromEntries(data.flatMap(item=>item.path&&item.signedUrl?[[item.path,item.signedUrl]]:[])))
   } catch {
    // Keep the existing URLs until the next refresh.
   }
  }
  void load()
  const timer=setInterval(()=>void load(),600000)
  return()=>{active=false;clearInterval(timer)}
 },[paths,bucket])
 return (token:string)=>urls[assets.find(asset=>asset.kind==='image'&&asset.name===assetName(token))?.path??'']
}

export function InlineMessage({body,assets,bucket}:{body:string;assets:Asset[];bucket:string}){
 const image=useImages(body,assets,bucket)
 return <>{body.split(marker).map((part,index)=>index%2
  ? image(part)?<img key={index} src={image(part)} alt="Genmoji" style={imageStyle}/>:<span key={index}>[Genmoji]</span>
  : <MediaLinkText key={index} text={part}/>)}</>
}

type Props = {value:string; onChange:(value:string)=>void; onPreparingChange?:(preparing:boolean)=>void; onImage:(file:File)=>boolean|Promise<boolean>;
 disabled?:boolean; maxLength:number; rows:number; placeholder?:string; style?:CSSProperties; label:string; assets?:Asset[]}
export const InlineGenmoji = forwardRef<HTMLDivElement,Props>(function InlineGenmoji(
 {value,onChange,onPreparingChange,onImage,disabled,maxLength,rows,placeholder,style,label,assets=[]},ref){
 const field=useRef<HTMLDivElement|null>(null)
 const previews=useRef(new Map<string,string>())
 const [error,setError]=useState('')
 const [loading,setLoading]=useState(false)
 const processing=useRef(false)
 const current=useRef<string|null>(null)
 const image=useImages(value,assets,'preshift-media')
 useEffect(()=>()=>{for(const url of previews.current.values())URL.revokeObjectURL(url);previews.current.clear()},[])
 useLayoutEffect(()=>{
  const element=field.current
  if(!element)return
  if(current.current!==value || (!element.hasChildNodes()&&value)){
   current.current=value
   element.replaceChildren(...(value ? value.split(marker) : []).map((part,index)=>{
    if(index%2===0)return document.createTextNode(part)
    const img=document.createElement('img')
    img.dataset.genmoji=part
    img.alt='Genmoji'
    img.contentEditable='false'
    Object.assign(img.style,imageStyle)
    return img
   }))
  }
  for(const img of element.querySelectorAll<HTMLImageElement>('img[data-genmoji]')){
   const token=img.dataset.genmoji!
   const url=previews.current.get(token)??image(token)
   if(url&&img.getAttribute('src')!==url)img.src=url
  }
 })
 function readBody(){
  const clone=field.current!.cloneNode(true) as HTMLDivElement
  for(const img of clone.querySelectorAll('img'))img.replaceWith(img.dataset.genmoji??'')
  // Read rendered line breaks from the clone using the same whitespace rules as the editor.
  clone.style.cssText='position:fixed;left:-99999px;white-space:pre-wrap'
  document.body.append(clone)
  const next=clone.innerText
  clone.remove()
  return next
 }
 function commit(){
  const next=readBody()
  if(next.length>maxLength){setError('This message is too long.');current.current=null;return}
  setError('')
  current.current=next
  if(!next&&!processing.current)field.current?.replaceChildren()
  onChange(next)
 }
 async function insert(source:File|string, node:HTMLImageElement) {
  if(disabled||processing.current){node.remove();return}
  processing.current=true
  setLoading(true)
  onPreparingChange?.(true)
  setError('')
  try {
   const file=typeof source==='string'
    ? await fetch(source).then(response=>response.blob()).then(blob=>new File([blob],'Genmoji',{type:blob.type}))
    : source
   const png=await prepareGenmoji(file)
   if(!field.current?.contains(node))return
   const token='[genmoji:'+crypto.randomUUID().replace(/-/g,'')+']'
   if(readBody().length+token.length>maxLength)throw Error('Shorten the text before adding a Genmoji.')
   const blob=await fetch(png).then(response=>response.blob())
   if(!field.current?.contains(node))return
   if(!await onImage(new File([blob],assetName(token),{type:'image/png'})))throw Error('Could not save this Genmoji.')
   if(!field.current?.contains(node))return
   node.dataset.genmoji=token
   const preview=URL.createObjectURL(blob)
   previews.current.set(token,preview)
   node.src=preview
   commit()
  } catch(error) {
   node.remove()
   if(field.current)commit()
   setError((error as Error).message||'Could not insert this Genmoji. Try pasting it again.')
  } finally {
   processing.current=false
   setLoading(false)
   onPreparingChange?.(false)
  }
 }
 function imagePlaceholder() {
  const node=document.createElement('img')
  node.alt='Genmoji'
  node.dataset.pendingGenmoji=''
  node.contentEditable='false'
  Object.assign(node.style,imageStyle)
  return node
 }
 return <><div ref={element=>{field.current=element;if(typeof ref==='function')ref(element);else if(ref)ref.current=element}}
  role="textbox" aria-label={label} aria-multiline="true" aria-disabled={disabled&&!loading} aria-busy={loading} aria-placeholder={placeholder}
  contentEditable={!disabled||loading} className="inline-genmoji-editor" data-placeholder={placeholder}
  style={{background:'var(--app-card)',color:'var(--app-text)',border:'1px solid var(--app-border)',borderRadius:12,padding:12,minHeight:rows+'lh',whiteSpace:'pre-wrap',overflowWrap:'anywhere',...style}}
  onInput={event=>{
   const nativeImages=event.currentTarget.querySelectorAll<HTMLImageElement>('img:not([data-genmoji]):not([data-pending-genmoji])')
   for(const native of nativeImages) {
    const url=native.getAttribute('src')??''
    const element=native.closest('picture')??native
    if(!localImage.test(url)||processing.current){element.remove();continue}
    const anchor=imagePlaceholder()
    element.replaceWith(anchor)
    // WebKit can leave the caret inside the replaced picture.
    if(document.activeElement===field.current){
     const selection=window.getSelection()
     const range=document.createRange()
     range.setStartAfter(anchor)
     range.collapse(true)
     selection?.removeAllRanges()
     selection?.addRange(range)
    }
    void insert(url,anchor)
   }
   if(!processing.current)commit()
  }}
  onPaste={event=>{
   event.preventDefault()
   if(processing.current||disabled)return
   const blob=Array.from(event.clipboardData.files).find(file=>['image/png','image/jpeg','image/webp'].includes(file.type))
   // Safari can supply a Genmoji picture as clipboard HTML without an image file.
   const html=event.clipboardData.getData('text/html')
   const picture=document.createElement('template')
   if(!blob&&html)picture.innerHTML=html
   const src=picture.content.querySelector('img')?.getAttribute('src')??''
   const source=blob??(localImage.test(src)?src:null)
   if(!source){document.execCommand('insertText',false,event.clipboardData.getData('text/plain'));return}
   const selection=window.getSelection()
   if(!selection?.rangeCount)return
   const range=selection.getRangeAt(0)
   if(!field.current?.contains(range.commonAncestorContainer))return
   const node=imagePlaceholder()
   range.deleteContents();range.insertNode(node);range.setStartAfter(node);range.collapse(true)
   selection.removeAllRanges();selection.addRange(range)
   void insert(source,node)
  }} onDrop={event=>event.preventDefault()}/>
  <style>{'.inline-genmoji-editor:empty::before{content:attr(data-placeholder);opacity:.55;pointer-events:none}'}</style>
  {error&&<span role="status">{error}</span>}</>
})

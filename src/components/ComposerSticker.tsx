import {useRef,useState,type ClipboardEvent,type ReactNode} from 'react'

const imageTypes = ['image/png','image/jpeg','image/webp']
type AddImage = (file:File) => void | Promise<unknown>

function stickerFile(blob:Blob) {
 const extension=blob.type==='image/jpeg'?'jpg':blob.type.split('/')[1]
 return new File([blob],'Genmoji.'+extension,{type:blob.type})
}

export function pasteComposerImage(event:ClipboardEvent,add:AddImage,disabled=false) {
 const image=Array.from(event.clipboardData.files).find(file=>imageTypes.includes(file.type))
 if (!image) return false
 event.preventDefault()
 if (!disabled) void add(stickerFile(image))
 return true
}

export function ComposerSticker({disabled,onImage,children,summary="Add a Genmoji"}:{disabled:boolean;onImage:AddImage;children?:ReactNode;summary?:string}) {
 const [message,setMessage]=useState('')
 const processing=useRef(false)

 return <details>
  <summary>{summary}</summary>
  <p>Tap the field, then choose a Genmoji from your Apple keyboard or paste a copied sticker.</p>
  <div role="textbox" aria-label="Insert Genmoji from keyboard" contentEditable={!disabled}
   style={{border:'1px solid currentColor',borderRadius:'0.5rem',minHeight:'2.75rem',padding:'0.5rem'}}
   onPaste={event=>{pasteComposerImage(event,onImage,disabled)}}
   onInput={async event=>{
    const field=event.currentTarget
    const source=field.querySelector('img')?.getAttribute('src')??''
    field.replaceChildren()
    if(disabled||processing.current)return
    if(!/^(data:image\/(png|jpeg|webp);base64,|blob:)/.test(source)){
     setMessage('Choose a Genmoji from your keyboard or paste a copied sticker image.')
     return
    }
    processing.current=true
    setMessage('')
    try{
     const image=await (await fetch(source)).blob()
     if(!imageTypes.includes(image.type)) throw Error()
     await onImage(stickerFile(image))
    }catch{
     setMessage('This sticker could not be read. Try copying and pasting it as an image.')
    }finally{processing.current=false}
   }}/>
  {children}
  {message&&<p role="status">{message}</p>}
 </details>
}

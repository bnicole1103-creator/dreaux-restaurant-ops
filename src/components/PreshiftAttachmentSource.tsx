import {useRef,useState} from 'react'
import {preshiftSourceAccept} from '../lib/preshiftMedia'
import {readTrainingFile,sourceLimit} from '../lib/trainingContent'

type Props={
 location:string
 disabled:boolean
 attachmentCount:number
 onBusy:(busy:boolean)=>void
 onAttach:(file:File)=>Promise<boolean>
 onInsert:(text:string)=>boolean
}

export function PreshiftAttachmentSource({location,disabled,attachmentCount,onBusy,onAttach,onInsert}:Props){
 const [file,setFile]=useState<File|null>(null)
 const [text,setText]=useState('')
 const [attached,setAttached]=useState(false)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const lock=useRef(false)

 function select(next:File){
  setFile(next);setText('');setAttached(false);setError('');setNotice('')
 }
 async function read(){
  if(!file||disabled||lock.current)return
  lock.current=true;onBusy(true);setError('');setNotice('')
  try{
   const result=await readTrainingFile(file,location,'preshift')
   setText(result.body)
   setNotice('Review the extracted text before adding it to the notes.')
  }catch(e){setError(String((e as {message?:string}).message??e))}
  finally{lock.current=false;onBusy(false)}
 }
 async function attach(){
  if(!file||disabled||lock.current||attached)return
  lock.current=true;setError('');setNotice('')
  try{
   if(await onAttach(file)){setAttached(true);setNotice('Original attached to the post draft.')}
   else setError('The original could not be attached. Check the upload message and try again.')
  }finally{lock.current=false}
 }

 return <fieldset disabled={disabled}>
  <legend>Flyer or instruction sheet</legend>
  <label>Upload a PDF or image<input type="file" accept={preshiftSourceAccept} onChange={event=>{
   const next=event.currentTarget.files?.[0]
   if(next)select(next)
   event.currentTarget.value=''
  }}/></label>
  <label>File text<textarea rows={4} maxLength={sourceLimit} value={text} onChange={event=>setText(event.target.value)}
   placeholder="Paste an image here, or review the text after choosing Read text."
   onPaste={event=>{
    const image=Array.from(event.clipboardData.files).find(item=>['image/png','image/jpeg','image/webp'].includes(item.type))
    if(!image)return
    event.preventDefault()
    const extension=image.type==='image/jpeg'?'jpg':image.type.split('/')[1]
    select(new File([image],'Pasted flyer.'+extension,{type:image.type}))
   }}/></label>
  {file&&<p>{file.name}</p>}
  <div className="feed-actions">
   <button type="button" disabled={!file} onClick={()=>void read()}>Read text</button>
   <button type="button" disabled={!text.trim()} onClick={()=>{
    if(onInsert(text.trim())){setText('');setNotice('File text added to the notes for the writer.');setError('')}
    else {setNotice('');setError('Shorten the text or remove other source notes to stay within 16,000 characters.')}
   }}>Add text to notes</button>
   <button type="button" disabled={!file||attached||attachmentCount>=6} onClick={()=>void attach()}>{attached?'Original attached':'Attach original to post'}</button>
  </div>
  <p>Read PDFs, JPG, PNG and WebP files up to 5 MB. {attachmentCount} of 6 post attachments used.</p>
  {error&&<p role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
 </fieldset>
}

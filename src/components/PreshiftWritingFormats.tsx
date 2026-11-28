import {useEffect,useRef,useState} from 'react'
import {supabase} from '../lib/supabase'

type WritingFormat={name:string;body:string}

export function PreshiftWritingFormats({location,format,onLoad}:{
 location:string;format:string;onLoad:(body:string)=>void
}){
 const [formats,setFormats]=useState<WritingFormat[]>([])
 const [name,setName]=useState('')
 const [selected,setSelected]=useState('')
 const [loading,setLoading]=useState(true)
 const [saving,setSaving]=useState(false)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const saveLock=useRef(false)

 useEffect(()=>{
  const controller=new AbortController()
  void (async()=>{
   try{
    const result=await supabase.from('preshift_writing_formats').select('name,body')
     .eq('location_id',location).order('name').abortSignal(controller.signal)
    if(controller.signal.aborted)return
    if(result.error)throw result.error
    setFormats(result.data??[])
   }catch(error){
    if(!controller.signal.aborted)setError(String((error as Error).message??error))
   }finally{
    if(!controller.signal.aborted)setLoading(false)
   }
  })()
  return ()=>controller.abort()
 },[location])

 function loadFormat(){
  const saved=formats.find(item=>item.name===selected)
  if(!saved)return
  onLoad(saved.body)
  setName(saved.name)
  setError('')
  setNotice('Loaded “'+saved.name+'”.')
 }

 async function saveFormat(){
  const trimmedName=name.trim()
  if(saveLock.current||!trimmedName||!format.trim())return
  saveLock.current=true
  setSaving(true)
  setError('')
  setNotice('')
  try{
   const {data,error}=await supabase.auth.getUser()
   if(error||!data.user)throw Error('Sign in again to save your writing format.')
   const result=await supabase.from('preshift_writing_formats').upsert(
    {location_id:location,user_id:data.user.id,name:trimmedName,body:format},
    {onConflict:'location_id,user_id,name'}
   )
   if(result.error)throw result.error
   setFormats(current=>[...current.filter(item=>item.name!==trimmedName),{name:trimmedName,body:format}]
    .sort((a,b)=>a.name.localeCompare(b.name)))
   setSelected(trimmedName)
   setName(trimmedName)
   setNotice('Saved “'+trimmedName+'” to your formats.')
  }catch(error){setError(String((error as Error).message??error))}
  finally{saveLock.current=false;setSaving(false)}
 }

 return <fieldset disabled={loading||saving}>
  <legend>My writing formats</legend>
  <label>Saved format<select value={selected} onChange={event=>setSelected(event.target.value)}>
   <option value="">Choose a format</option>
   {formats.map(item=><option key={item.name} value={item.name}>{item.name}</option>)}
  </select></label>
  <button type="button" disabled={!selected} onClick={loadFormat}>Load format</button>
  <label>Format name<input maxLength={80} value={name} onChange={event=>setName(event.target.value)}/></label>
  <button type="button" disabled={!name.trim()||!format.trim()} onClick={()=>void saveFormat()}>
   {saving?'Saving…':formats.some(item=>item.name===name.trim())?'Update saved format':'Save as new format'}
  </button>
  {error&&<p role="alert">{error}</p>}
  {notice&&<p role="status">{notice}</p>}
 </fieldset>
}

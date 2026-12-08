import {prepareGenmoji} from '../lib/genmoji'
import {useState} from 'react'

export function GenmojiInput({onAdd,disabled}:{onAdd:(image:string)=>void;disabled:boolean}) {
  const [message,setMessage]=useState('')
  const [loading,setLoading]=useState(false)

  async function add(file:File) {
    if(disabled || loading) return
    setLoading(true)
    try {
      onAdd(await prepareGenmoji(file))
      setMessage('Sticker added to your preview.')
    } catch (error) {
      setMessage((error as Error).message || 'This image could not be opened. Try a saved PNG.')
    } finally {
      setLoading(false)
    }
  }

  return <fieldset disabled={disabled||loading}><legend>Add a Genmoji</legend>
    <label>Paste a copied sticker image<input type="text" value="" onChange={()=>{}} onPaste={event=>{
      event.preventDefault()
      const file=event.clipboardData.files[0]
      if(file) void add(file)
      else setMessage('Your keyboard did not share an image. Choose a saved sticker below.')
    }}/></label>
    <label>Choose a sticker image<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event=>{
      const file=event.target.files?.[0]
      event.target.value=''
      if(file) void add(file)
    }}/></label>
    <span role="status">{loading?'Preparing sticker…':message}</span>
  </fieldset>
}

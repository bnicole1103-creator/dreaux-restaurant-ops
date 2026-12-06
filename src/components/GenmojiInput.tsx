import {useState} from 'react'

export function GenmojiInput({onAdd,disabled}:{onAdd:(image:string)=>void;disabled:boolean}) {
  const [message,setMessage]=useState('')
  const [loading,setLoading]=useState(false)

  async function add(file:File) {
    if(disabled || loading) return
    if(!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>8*1024*1024) {
      setMessage('Choose a PNG, JPEG or WebP image under 8 MB.')
      return
    }
    setLoading(true)
    const url=URL.createObjectURL(file)
    try {
      const image=new Image()
      image.src=url
      await image.decode()
      const canvas=document.createElement('canvas')
      const scale=Math.min(1,96/Math.max(image.width,image.height))
      canvas.width=Math.max(1,Math.round(image.width*scale))
      canvas.height=Math.max(1,Math.round(image.height*scale))
      const context=canvas.getContext('2d')
      if(!context) throw Error()
      context.drawImage(image,0,0,canvas.width,canvas.height)
      onAdd(canvas.toDataURL('image/png'))
      setMessage('Sticker added to your preview.')
    } catch {
      setMessage('This image could not be opened. Try a saved PNG.')
    } finally {
      URL.revokeObjectURL(url)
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

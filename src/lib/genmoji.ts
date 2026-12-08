export type GenmojiImage = `data:image/png;base64,${string}`
export function isGenmoji(value:unknown):value is GenmojiImage {
 return typeof value==='string' && value.length<=65536 && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(value)
}

export async function prepareGenmoji(file: File): Promise<GenmojiImage> {
 if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>8*1024*1024) {
  throw new Error('Choose a PNG, JPEG or WebP image under 8 MB.')
 }
 const url=URL.createObjectURL(file)
 try {
  const image=new Image()
  image.src=url
  await image.decode()
  const scale=Math.min(1,96/Math.max(image.width,image.height))
  const canvas=document.createElement('canvas')
  canvas.width=Math.max(1,Math.round(image.width*scale))
  canvas.height=Math.max(1,Math.round(image.height*scale))
  const context=canvas.getContext('2d')
  if(!context)throw new Error('Could not prepare this image.')
  context.drawImage(image,0,0,canvas.width,canvas.height)
  const png=canvas.toDataURL('image/png')
  if(!isGenmoji(png))throw new Error('Could not prepare this image.')
  return png
 } finally {
  URL.revokeObjectURL(url)
 }
}

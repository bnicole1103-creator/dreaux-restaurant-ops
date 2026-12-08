export const genmojiMarker = /(\[genmoji:[a-f0-9]{32}\])/g

export function plainGenmojiText(text: string) {
 return text.replace(genmojiMarker,'')
}

export function retainGenmojiNotes(generated: string, notes: string) {
 const lines=generated.split('\n')
 const comparable=(text:string)=>text.replace(/\s+/g,' ').trim()
 for(const line of notes.split('\n')){
  const markers=line.match(genmojiMarker)
  if(!markers||markers.every(marker=>lines.some(text=>text.includes(marker))))continue
  const plain=comparable(plainGenmojiText(line))
  const match=plain?lines.findIndex(text=>comparable(text)===plain):-1
  if(match>=0)lines[match]=line
  else lines.push('',line)
 }
 return lines.join('\n')
}

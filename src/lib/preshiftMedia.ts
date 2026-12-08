import {assertAttachmentSize, AttachmentSizeError, attachmentRejection} from './attachmentSize'
import {supabase} from './supabase'

const mediaTypes: Record<string, {extension:string;kind:'image'|'video'|'pdf'}> = {
 'image/jpeg': {extension:'jpg',kind:'image'},
 'image/png': {extension:'png',kind:'image'},
 'image/webp': {extension:'webp',kind:'image'},
 'image/gif': {extension:'gif',kind:'image'},
 'video/mp4': {extension:'mp4',kind:'video'},
 'video/quicktime': {extension:'mov',kind:'video'},
 'video/webm': {extension:'webm',kind:'video'},
 'application/pdf': {extension:'pdf',kind:'pdf'},
}
export type MediaAsset={path:string;kind:'image'|'video'|'pdf';name:string;caption:string}
export const preshiftMediaAccept=Object.keys(mediaTypes).join(',')+',.pdf'
export const preshiftSourceAccept='.pdf,.jpg,.jpeg,.png,.webp'

export async function uploadPreshiftMedia(location:string,existingCount:number,files:File[],onUploaded:(asset:MediaAsset)=>void) {
 if(files.length+existingCount>6)throw Error('Use up to 6 attachments.')
 const validated=files.map(file=>{
  const mime=file.type||(/\.pdf$/i.test(file.name)?'application/pdf':'')
  const type=mediaTypes[mime]
  if(!Object.prototype.hasOwnProperty.call(mediaTypes,mime))throw Error('Use JPG, PNG, WebP, GIF, PDF, MP4, MOV or WebM.')
  if(!file.name.trim())throw Error('Choose a named attachment.')
  return {file,mime,...type}
 })
 if(!validated.length)return
 for(const {file,kind} of validated){
  try{assertAttachmentSize(file,kind==='video')}catch(error){
   if(error instanceof AttachmentSizeError)throw Error(await attachmentRejection(error))
   throw error
  }
  if(kind==='pdf'&&await file.slice(0,5).text()!=='%PDF-')throw Error('Export the file as a PDF and try again.')
 }
 const {data,error}=await supabase.auth.getUser()
 if(error||!data.user)throw Error('Sign in again before uploading.')
 for(const {file,mime,extension,kind} of validated){
  const path=location+'/'+data.user.id+'/'+crypto.randomUUID()+'.'+extension
  const result=await supabase.storage.from('preshift-media').upload(path,file,{contentType:mime,upsert:false})
  if(result.error)throw result.error
  onUploaded({path,kind,name:file.name.slice(0,255),caption:''})
 }
}

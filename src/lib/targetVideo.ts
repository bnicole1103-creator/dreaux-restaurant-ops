import {assertAttachmentSize} from './attachmentSize'

export const targetVideoBucket='sales-target-videos'
export function targetVideoFile(file:File){
 const formats:Record<string,{mime:string;extension:string}>={
  'video/mp4':{mime:'video/mp4',extension:'mp4'},
  'video/quicktime':{mime:'video/quicktime',extension:'mov'},
  'video/webm':{mime:'video/webm',extension:'webm'},
 }
 const fallback:Record<string,string>={mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm'}
 const type=file.type||fallback[file.name.split('.').pop()?.toLowerCase()||'']
 const format=formats[type]
 if(!format)throw Error('Choose an MP4, MOV or WebM video. MP4 is recommended for playback across devices.')
 assertAttachmentSize(file,true)
 return format
}

export const attachmentLimit = 50 * 1024 * 1024
export const videoUploadHint = 'For a 90-second clip, export at 720p and aim for 4 Mbps total or less. Check that the saved file is under 50 MB.'

export class AttachmentSizeError extends Error {
 constructor(readonly file: File, readonly video = file.type.startsWith('video/')) {
  super(file.size === 0 ? 'This attachment is empty. Choose a saved copy and try again.' : 'Each attachment must be 50 MB or smaller.')
 }
}

export function assertAttachmentSize(file: File, video = file.type.startsWith('video/')) {
 if (file.size < 1 || file.size > attachmentLimit) throw new AttachmentSizeError(file, video)
}

function readVideoSeconds(file: File): Promise<number | null> {
 return new Promise(resolve => {
  const video = document.createElement('video')
  const url = URL.createObjectURL(file)
  const finish = (seconds: number | null) => {
   clearTimeout(timer)
   video.onloadedmetadata = null
   video.onerror = null
   video.removeAttribute('src')
   URL.revokeObjectURL(url)
   resolve(seconds)
  }
  const timer = setTimeout(() => finish(null), 4000)
  video.preload = 'metadata'
  video.onloadedmetadata = () => finish(video.duration)
  video.onerror = () => finish(null)
  video.src = url
 })
}

export async function attachmentRejection(error: AttachmentSizeError, readSeconds = readVideoSeconds) {
 const {file} = error
 if (!error.video || file.size === 0) return error.message

 const size = (file.size / (1024 * 1024)).toFixed(1)
 const prefix = `This video is ${size} MB. The limit is 50 MB per video.`
 const shorterExport = `To keep more of the clip, export a smaller copy. ${videoUploadHint}`
 const seconds = await readSeconds(file).catch(() => null)
 if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) {
  return `${prefix} Duration couldn’t be read. ${shorterExport}`
 }
 // Leave headroom for clips whose bitrate varies across the recording.
 const estimatedSeconds = Math.floor(seconds * attachmentLimit / file.size * 0.95)
 const duration = `This video is ${Number(seconds.toFixed(1))} seconds long and ${size} MB. The limit is 50 MB per video.`
 return estimatedSeconds >= 1
  ? `${duration} Try trimming to about ${estimatedSeconds} ${estimatedSeconds === 1 ? 'second' : 'seconds'} at the same quality. ${shorterExport}`
  : `${duration} ${shorterExport}`
}

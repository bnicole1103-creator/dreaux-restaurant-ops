import type {bookingPlanningOperations} from './bookingPlanning.worker'

type Operations=typeof bookingPlanningOperations
export function bookingPlanning<K extends keyof Operations>(
 operation:K,args:Parameters<Operations[K]>,signal?:AbortSignal,
):Promise<ReturnType<Operations[K]>>{
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(signal.reason);return}
  const worker=new Worker(new URL('./bookingPlanning.worker.ts',import.meta.url),{type:'module'})
  const finish=()=>{
   clearTimeout(timeout)
   signal?.removeEventListener('abort',abort)
   worker.terminate()
  }
  const abort=()=>{finish();reject(signal?.reason)}
  const timeout=setTimeout(()=>{finish();reject(Error('Availability took too long. Try again or choose another time.'))},12000)
  signal?.addEventListener('abort',abort,{once:true})
  worker.onmessage=event=>{
   finish()
   if(event.data.error)reject(Error(event.data.error))
   else resolve(event.data.result)
  }
  worker.onerror=()=>{finish();reject(Error('Availability could not be checked. Please retry.'))}
  try{worker.postMessage({operation,args})}catch(error){finish();reject(error)}
 })
}

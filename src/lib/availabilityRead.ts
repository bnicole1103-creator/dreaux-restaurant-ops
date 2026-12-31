// Only for idempotent reads. Never wrap a booking, invitation or SMS mutation.
export const isTransientAvailabilityError=(error:unknown)=>{
 const e=error as {name?:string;message?:string;code?:string;status?:number}|null
 return [408,429,502,503,504,520].includes(e?.status??0)||
  /AbortError|TimeoutError|timed? ?out|signal.*abort|aborted|failed to fetch|network.?error|fetch failed|connection reset|statement timeout|canceling statement|57014/i.test([e?.name,e?.message,e?.code,String(error)].join(' '))
}
export async function readAvailability<T>(
 read:(signal:AbortSignal)=>PromiseLike<{data:T;error:unknown;status?:number}>,
 parent?:AbortSignal,timeoutMs=12000,delayMs=350,
):Promise<T>{
 for(let attempt=0;attempt<2;attempt++){
  parent?.throwIfAborted()
  const controller=new AbortController()
  const abort=()=>controller.abort(parent?.reason)
  parent?.addEventListener('abort',abort,{once:true})
  const timer=setTimeout(()=>controller.abort(new DOMException('Availability request timed out','TimeoutError')),timeoutMs)
  let onAbort:()=>void=()=>{}
  try{
   const canceled=new Promise<never>((_,reject)=>{
    onAbort=()=>reject(controller.signal.reason)
    controller.signal.addEventListener('abort',onAbort,{once:true})
   })
   const response=await Promise.race([Promise.resolve(read(controller.signal)),canceled])
   controller.signal.throwIfAborted()
   if(response.error){
    const original=response.error as {message?:string;name?:string;code?:string}
    throw Object.assign(new Error(String(original.message??response.error)),{name:original.name??'Error',code:original.code,status:response.status})
   }
   return response.data
  }catch(error){
   parent?.throwIfAborted()
   if(attempt===1||!isTransientAvailabilityError(error))throw error
  }finally{
   clearTimeout(timer)
   parent?.removeEventListener('abort',abort)
   controller.signal.removeEventListener('abort',onAbort)
  }
  await new Promise<void>((resolve,reject)=>{
   const abort=()=>{clearTimeout(timer);parent?.removeEventListener('abort',abort);reject(parent?.reason)}
   const timer=setTimeout(()=>{parent?.removeEventListener('abort',abort);resolve()},delayMs)
   if(parent?.aborted)abort()
   else parent?.addEventListener('abort',abort,{once:true})
  })
 }
 throw Error('Availability could not be verified.')
}

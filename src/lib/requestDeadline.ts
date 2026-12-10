export function withRequestDeadline<T>(request:PromiseLike<T>,message:string,ms=12000):Promise<T>{
  let timer:ReturnType<typeof setTimeout>
  const deadline=new Promise<never>((_,reject)=>{
    timer=setTimeout(()=>reject(new Error(message)),ms)
  })
  return Promise.race([request,deadline]).finally(()=>clearTimeout(timer))
}

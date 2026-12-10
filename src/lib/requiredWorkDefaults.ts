import {workingPositionKey} from './workingPositions'

export function requiredWorkDefaults(position:string){
 const role=workingPositionKey(position)
 const selling=role==='server'||role==='bartender'
 const support=['food runner','busser','busser / food runner'].includes(role)
 return {
  requires_closeout:selling||role==='manager',
  requires_quiz:selling||role==='host',
  requires_disposal:support,
  requires_tasks:selling||support||role==='host',
 }
}

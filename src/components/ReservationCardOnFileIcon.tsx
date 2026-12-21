import {useEffect,useState} from 'react'
import {readConfirmation} from '../lib/confirmationSummary'
import {watchReservations} from '../lib/reservationRefresh'

export function ReservationCardOnFileIcon({location,reservationId}:{location:string;reservationId:string}){
  const key=location+':'+reservationId
  const [savedKey,setSavedKey]=useState('')

  useEffect(()=>{
    if(!location||!reservationId)return
    let active=true
    let sequence=0
    const refresh=()=>{
      const ticket=++sequence
      void readConfirmation(location,reservationId)
        .then(status=>{
          if(active&&ticket===sequence)setSavedKey(status?.square_card_saved===true?key:'')
        })
        .catch(()=>{
          if(active&&ticket===sequence)setSavedKey('')
        })
    }
    refresh()
    const unsubscribe=watchReservations(location,refresh)
    return ()=>{active=false;unsubscribe()}
  },[location,reservationId,key])

  return savedKey===key
    ? <span role="img" aria-label="Card on file" title="Card on file" style={{marginInlineStart:'0.3em'}}>💳</span>
    : null
}

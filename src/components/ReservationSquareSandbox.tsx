import {useEffect, useRef, useState} from 'react'
import {supabase} from '../lib/supabase'

type SquareCard = {
  attach: (element: HTMLElement) => Promise<void>
  destroy: () => Promise<boolean>
  tokenize: (details: {
    intent: 'STORE'
    customerInitiated: boolean
    sellerKeyedIn: boolean
    billingContact: {countryCode: string}
  }) => Promise<{status: string; token?: string}>
}
type SquareSdk = {
  payments: (applicationId: string, locationId: string) => {card: () => Promise<SquareCard>}
}
type Config = {applicationId: string; locationId: string; saved: boolean}
const squareWindow = window as Window & {Square?: SquareSdk}
const sdkRequests = new Map<boolean, Promise<SquareSdk>>()

function loadSquare(live: boolean) {
  const pending = sdkRequests.get(live)
  if (pending) return pending
  const request = new Promise<SquareSdk>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = live ? 'https://web.squarecdn.com/v1/square.js' : 'https://sandbox.web.squarecdn.com/v1/square.js'
    script.onload = () => {
      if (squareWindow.Square) resolve(squareWindow.Square)
      else reject(new Error('Square card entry did not load.'))
    }
    script.onerror = () => {
      script.remove()
      reject(new Error('Square card entry could not load.'))
    }
    document.head.appendChild(script)
  }).catch(error => {
    sdkRequests.delete(live)
    throw error
  })
  sdkRequests.set(live,request)
  return request
}

async function requestCard(live: boolean, body: Record<string, unknown>) {
  const result = await supabase.functions.invoke(live ? 'reservation-square-live-card' : 'reservation-square-sandbox', {body})
  if (result.error) {
    const details = await result.error.context?.json?.().catch(() => null)
    throw Error(details?.error || 'The Square connection is unavailable.')
  }
  return result.data as Config
}

export function ReservationSquareSandbox({token,live=false,onSaved}: {token: string;live?:boolean;onSaved?:()=>void}) {
  const host = useRef<HTMLDivElement>(null)
  const card = useRef<SquareCard>()
  const lock = useRef(false)
  const [ready, setReady] = useState(false)
  const [saved, setSaved] = useState(false)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    let instance: SquareCard | undefined
    setReady(false)
    setError('')
    void (async () => {
      try {
        const config = await requestCard(live,{action:'load',token})
        if (!active) return
        if (config.saved) {setSaved(true);onSaved?.();return}
        const sdk = await loadSquare(live)
        if (!active || !host.current) return
        instance = await sdk.payments(config.applicationId,config.locationId).card()
        if (!active || !host.current) {
          await instance.destroy()
          return
        }
        await instance.attach(host.current)
        if (active) {
          card.current = instance
          setReady(true)
        }
      } catch (error) {
        if (active) setError((error as Error).message)
      }
    })()
    return () => {
      active = false
      card.current = undefined
      if (instance) void instance.destroy().catch(() => {})
    }
  },[token,attempt,live,onSaved])

  async function save() {
    if (!consent || !card.current || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const result = await card.current.tokenize({
        intent:'STORE',customerInitiated:true,sellerKeyedIn:false,billingContact:{countryCode:'US'},
      })
      if (result.status !== 'OK' || !result.token) throw Error('Check the card details and try again.')
      const response = await requestCard(live,{action:'save',token,source:result.token,consent:true,policyVersion:'attendance-fee-v1'})
      if (!response.saved) throw Error('Square did not confirm the card was saved.')
      setSaved(true)
      onSaved?.()
      setReady(false)
      if (card.current) await card.current.destroy().catch(() => {})
      card.current = undefined
    } catch (error) {
      setError((error as Error).message)
    } finally {
      setBusy(false)
      lock.current = false
    }
  }

  return <section aria-label={live?"Card and reservation fee authorization":"Square Sandbox card test"}>
    <h2>{live?"Card on file":"Square Sandbox card test"}</h2>
    {live?<><p>Your booking isn’t complete until you add a card on file and tap Confirm. There is no charge at booking.</p>
      <p>Your whole party must arrive within 15 minutes of your reservation time. After that, the reservation is canceled and seating is based on walk-in availability.</p>
      <p>Update your party size at least 24 hours ahead. JusTini’s may charge $25 per missing guest based on the headcount at that cutoff, including a full no-show. For bookings made within 24 hours, the original headcount applies.</p></>:<p>Use a Square test card. Saving it leaves the reservation status unchanged and costs nothing.</p>}
    {saved ? <p role="status"><strong>{live?"Card saved. You can now confirm your reservation.":"Test card saved in Square Sandbox."}</strong></p> : <>
      <div ref={host}/>
      <label><input type="checkbox" checked={consent} disabled={busy} onChange={event=>setConsent(event.target.checked)}/>
        {live?"I authorize JusTini’s to save this card and charge the reservation fee above if it applies.":"I agree to save this test card in Square Sandbox for this reservation."}</label>
      <button type="button" className="primary-button" disabled={!ready||!consent||busy} onClick={()=>void save()}>
        {busy?'Saving…':live?'Save card':'Save test card'}
      </button>
      {!ready&&!error&&<p role="status">Loading Square card entry…</p>}
      {error&&<p role="alert">{error} {!ready&&<button type="button" onClick={()=>setAttempt(value=>value+1)}>Retry</button>}</p>}
    </>}
  </section>
}

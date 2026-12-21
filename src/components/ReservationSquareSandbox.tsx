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
let sdkRequest: Promise<SquareSdk> | undefined

function loadSquare() {
  if (squareWindow.Square) return Promise.resolve(squareWindow.Square)
  sdkRequest ??= new Promise<SquareSdk>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://sandbox.web.squarecdn.com/v1/square.js'
    script.onload = () => {
      if (squareWindow.Square) resolve(squareWindow.Square)
      else reject(new Error('Square Sandbox did not load.'))
    }
    script.onerror = () => {
      script.remove()
      reject(new Error('Square Sandbox could not load.'))
    }
    document.head.appendChild(script)
  }).catch(error => {
    sdkRequest = undefined
    throw error
  })
  return sdkRequest
}

async function requestCard(body: Record<string, unknown>) {
  const result = await supabase.functions.invoke('reservation-square-sandbox', {body})
  if (result.error) {
    const details = await result.error.context?.json?.().catch(() => null)
    throw Error(details?.error || 'The Square Sandbox connection is unavailable.')
  }
  return result.data as Config
}

export function ReservationSquareSandbox({token}: {token: string}) {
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
        const config = await requestCard({action:'load',token})
        if (!active) return
        if (config.saved) return setSaved(true)
        const sdk = await loadSquare()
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
  },[token,attempt])

  async function save() {
    if (!consent || !card.current || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const result = await card.current.tokenize({
        intent:'STORE',customerInitiated:true,sellerKeyedIn:false,billingContact:{countryCode:'US'},
      })
      if (result.status !== 'OK' || !result.token) throw Error('Check the Square test card details and try again.')
      const response = await requestCard({action:'save',token,source:result.token,consent:true})
      if (!response.saved) throw Error('Square did not confirm the test card was saved.')
      setSaved(true)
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

  return <section aria-label="Square Sandbox card test">
    <h2>Square Sandbox card test</h2>
    <p>Use a Square test card. Saving it leaves the reservation status unchanged and costs nothing.</p>
    {saved ? <p role="status"><strong>Test card saved in Square Sandbox.</strong></p> : <>
      <div ref={host}/>
      <label><input type="checkbox" checked={consent} disabled={busy} onChange={event=>setConsent(event.target.checked)}/>
        I agree to save this test card in Square Sandbox for this reservation.</label>
      <button type="button" className="primary-button" disabled={!ready||!consent||busy} onClick={()=>void save()}>
        {busy?'Saving…':'Save test card'}
      </button>
      {!ready&&!error&&<p role="status">Loading Square Sandbox…</p>}
      {error&&<p role="alert">{error} {!ready&&<button type="button" onClick={()=>setAttempt(value=>value+1)}>Retry</button>}</p>}
    </>}
  </section>
}

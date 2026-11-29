import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'

type Offer = {
 state: 'preparing' | 'ready' | 'confirmed' | 'canceled' | 'expired' | 'unavailable'
 expires_at: string | null
}
type Response = 'confirmed' | 'canceled'

export function WalkinTableOfferPage() {
 const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '')
 const [offer, setOffer] = useState<Offer>()
 const [busy, setBusy] = useState(false)
 const [error, setError] = useState('')
 const pending = useRef(false)
 const load = useCallback(async (response?: Response) => {
  if (!token || pending.current) return
  pending.current = true
  if (response) setBusy(true)
  try {
   const {data, error} = await supabase.rpc('walkin_guest_table_offer', {
    p_token: token, p_response: response ?? null,
   }).abortSignal(AbortSignal.timeout(15000))
   if (error) throw error
   setOffer(data)
   setError('')
  } catch {
   setError('Could not check your table. Try again or see the host.')
  } finally {
   pending.current = false
   if (response) setBusy(false)
  }
 }, [token])
 useEffect(() => { void load() }, [load])
 useEffect(() => {
  if (!offer || !['preparing','ready','confirmed'].includes(offer.state)) return
  const timer = window.setInterval(() => { if (!document.hidden) void load() }, 3000)
  return () => window.clearInterval(timer)
 }, [offer?.state, load])
 const deadline = offer?.expires_at && new Date(offer.expires_at).toLocaleTimeString('en-US', {
  timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit', second: '2-digit',
 })
 return <main className="page" style={{maxWidth:600, margin:'24px auto', padding:24}}>
  <h1>Your walk-in table at JusTini’s</h1>
  {error && <p role="alert">{error} <button type="button" onClick={() => void load()}>Try again</button></p>}
  {!token && <p>This link is incomplete. Please see the host.</p>}
  {token && !offer && !error && <p role="status">Checking your table…</p>}
  <div aria-live="polite">
   {offer?.state === 'preparing' && <p>The host is starting your hold. This page updates automatically.</p>}
   {offer?.state === 'ready' && <p>Your table is ready. Please check in with the host by {deadline} Central.</p>}
   {offer?.state === 'confirmed' && <p>Confirmed. Please check in with the host by {deadline} Central.</p>}
   {offer?.state === 'canceled' && <p>You canceled your spot on the walk-in waitlist.</p>}
   {offer?.state === 'expired' && <p>The five-minute hold has ended. Please see the host for availability.</p>}
   {offer?.state === 'unavailable' && <p>This offer is no longer available. Please see the host.</p>}
  </div>
  {(offer?.state === 'ready' || offer?.state === 'confirmed') && <div className="wt-actions">
   {offer.state === 'ready' && <button className="primary-button" type="button" disabled={busy} onClick={() => void load('confirmed')}>Confirm table</button>}
   <button type="button" disabled={busy} onClick={() => { if (window.confirm('Cancel your spot on the walk-in waitlist?')) void load('canceled') }}>Cancel my spot</button>
  </div>}
 </main>
}

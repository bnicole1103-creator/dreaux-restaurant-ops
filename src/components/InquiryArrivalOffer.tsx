import './InquiryArrivalOffer.css'
import { TaskDialog } from './TaskDialog'
import {readAvailability} from '../lib/availabilityRead'
import {requireCapacitySnapshot} from '../lib/availabilitySnapshot'
import { inquiryReservationFields } from '../lib/inquiryReservationFields'
import { inquirySeatingPreference } from '../lib/reservationSeating'
import { useEffect, useRef, useState } from 'react'
import type { InquiryReservationSource } from './InquiryReservationDialog'
import { type availableInquiryArrivalOffers, arrivalClockValue, maxInquiryOfferTimes } from '../lib/inquiryArrivalOptions'
import {bookingPlanning} from '../lib/bookingPlanningWorker'
import { TimeInput12 } from './TimeInput12'
import { time12 } from '../lib/time12'
import { confirmationOrigin } from '../lib/reservationConfirmation'
import { messageComposerUrl } from '../lib/messageComposer'
import { supabase } from '../lib/supabase'

type Selection = { day: string; arrival: string }
type Arrivals = ReturnType<typeof availableInquiryArrivalOffers>
const centralDate = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit'})

type ArrivalOfferProps={
  location: string
  inquiry: InquiryReservationSource
  onUse?: (day: string, time: string) => void
}
export function InquiryArrivalOffer(props:ArrivalOfferProps){
 const {location,inquiry}=props
 const key=JSON.stringify([location,inquiry.source,inquiry.id,inquiry.date,inquiry.guests,inquirySeatingPreference(inquiry.details)])
 return <InquiryArrivalOfferContent key={key} {...props}/>
}
function InquiryArrivalOfferContent({location,inquiry,onUse}:ArrivalOfferProps){
  const [messagesOpen, setMessagesOpen] = useState(false)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [offer, setOffer] = useState<{ link: string; arrivals: Arrivals; explanation: string } | null>(null)
  const [availability, setAvailability] = useState<{ arrivals: Arrivals; fingerprint: string; closing: Date | null } | null>(null)
  const [chosenMinutes, setChosenMinutes] = useState<number[]>([])
  const [manualTime, setManualTime] = useState('')
  const [busy, setBusy] = useState<'checking' | 'generating' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const lock = useRef(false)
  const checking = useRef<AbortController|null>(null)
  useEffect(()=>()=>checking.current?.abort(),[location,inquiry.id,inquiry.source,inquiry.date])
  const args = { p_location: location, p_source: inquiry.source, p_inquiry: inquiry.id }
  const guests = Number(inquiry.guests)
  const canOffer = /^\d{4}-\d{2}-\d{2}$/.test(inquiry.date) && Number.isInteger(guests) && guests >= 1 && guests <= 500

  useEffect(() => {
    let active = true
    async function refresh() {
      try {
        const result = await supabase.rpc('inquiry_arrival_offer_selection', args).abortSignal(AbortSignal.timeout(10000))
        if (active && !result.error) setSelection(result.data)
      } catch {
        // A temporary refresh failure does not erase the last known selection.
      }
    }
    void refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !lock.current) void refresh()
    }, 15000)
    return () => { active = false; window.clearInterval(timer) }
  }, [location, inquiry.source, inquiry.id])

  async function checkAvailability() {
    if (lock.current || !canOffer) return
    lock.current = true
    const controller=new AbortController()
    checking.current=controller
    setBusy('checking')
    setAvailability(null)
    setOffer(null)
    setError('')
    setNotice('')
    try {
      const capacity = requireCapacitySnapshot(await readAvailability(signal=>supabase.rpc('reservation_capacity_load', {
        p_location_id: location, p_day: inquiry.date,
      }).abortSignal(signal),controller.signal),inquiry.date)
      const arrivals = await bookingPlanning('offers',[capacity,inquiry],controller.signal)
      if(controller.signal.aborted)return
      const closing = capacity.configured && !capacity.config.closed && Number.isFinite(capacity.close)
        ? new Date(capacity.close * 60000) : null
      setAvailability({ arrivals, fingerprint: capacity.fingerprint, closing })
      setChosenMinutes(current => current.filter(minute => arrivals.some(option => option.minute === minute)))
    } catch (caught) {
      if(controller.signal.aborted)return
      setAvailability(null)
      setChosenMinutes([])
      setError('Unable to verify available times. Choose available times to retry.')
    } finally {
      if(checking.current===controller)checking.current=null
      lock.current = false
      setBusy(null)
    }
  }

  function addManualTime() {
    if (!availability || lock.current) return
    setError('')
    setNotice('')
    const option = availability.arrivals.find(item => arrivalClockValue(new Date(item.minute * 60000)) === manualTime)
    if (!option) {
      setError(`${time12(manualTime)} is not available for this party on ${inquiry.date}. Choose another time or refresh availability.`)
      return
    }
    if (chosenMinutes.includes(option.minute)) {
      setNotice(`${time12(manualTime)} is already selected.`)
      return
    }
    if (chosenMinutes.length >= maxInquiryOfferTimes) return
    setChosenMinutes(current => [...current, option.minute])
    setManualTime('')
    setNotice(`${time12(manualTime)} added to the times to offer.`)
  }

  async function generate(dateAndWaitlistOnly = false) {
    if (lock.current || !canOffer || (!dateAndWaitlistOnly && !availability)) return
    const arrivals = dateAndWaitlistOnly ? [] : (availability?.arrivals ?? []).filter(option => chosenMinutes.includes(option.minute))
    if (!dateAndWaitlistOnly && !arrivals.length) return
    const replace = !!selection
    if (replace && !window.confirm('Replace this offer and ask the guest to make a new selection?')) return
    lock.current = true
    setBusy('generating')
    setError('')
    setNotice('')
    try {
      const {name, phone, email, time} = inquiryReservationFields(inquiry)
      const result = await supabase.rpc('inquiry_guest_followup_create', {
        ...args, p_day: inquiry.date, p_party: guests, p_minutes: arrivals.map(option=>option.minute),
        p_fingerprint: dateAndWaitlistOnly ? null : availability?.fingerprint ?? null, p_replace: replace,
        p_contact: {name, phone, email, time, details: {seatingPreference: inquirySeatingPreference(inquiry.details)}},
      }).abortSignal(AbortSignal.timeout(15000))
      if (result.error) throw result.error
      setSelection(null)
      const closing = availability?.closing
      const closeTime = closing && arrivalClockValue(closing)
      const explanation = closing && closeTime && /^\d{2}:\d{2}$/.test(time)
        && centralDate.format(closing) === inquiry.date && time >= closeTime
        ? 'The time requested is unavailable as the restaurant closes at ' + time12(closeTime) + ' on ' + inquiry.date + '. '
        : dateAndWaitlistOnly ? 'Unfortunately, the requested time is unavailable. ' : ''
      setOffer({ link: confirmationOrigin + '/reservation-arrival-options#token=' + result.data, arrivals, explanation })
      setAvailability(null)
    } catch (caught) {
      setAvailability(null)
      setChosenMinutes([])
      setError((caught as Error).message || 'Could not generate the guest link. Please try again.')
    } finally {
      lock.current = false
      setBusy(null)
    }
  }

  const time = selection && arrivalClockValue(new Date(selection.arrival))
  const preference = inquirySeatingPreference(inquiry.details)
  function arrivalLabel(option: Arrivals[number]) {
    const time = time12(arrivalClockValue(new Date(option.minute * 60000)))
    const area = preference === 'indoor' && option.area === 'outdoor seating in the Courtyard'
      ? 'outdoor Courtyard seating only' : option.area
    return area ? time + ' (' + area + ')' : time
  }
  const offeredTimes = offer?.arrivals.map(arrivalLabel).join(', ')
  const noAlternateTimes = offer?.arrivals.length === 0
  const message = offer && 'JusTini’s New Orleans: Thanks for your reservation inquiry. ' +
    (offer.explanation || (offeredTimes ? 'Available on ' + inquiry.date + ': ' + offeredTimes + ' Central. ' : '')) +
    'Use this link to ' + (offeredTimes ? 'choose a time, ' : '') +
    'pick another date or join the waitlist: ' + offer.link
  const sms = message && messageComposerUrl(inquiry.phone, message, /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent))

  return <section aria-label="Alternate arrival times">
    {selection && time && <>
      <p role="status"><strong>Guest selected {time12(time)} Central on {selection.day}.</strong></p>
      {onUse && <button type="button" onClick={() => onUse(selection.day, time)}>Use guest’s selected time</button>}
    </>}
    {canOffer && <button type="button" onClick={() => setMessagesOpen(true)}>Guest messages</button>}
    {messagesOpen && <TaskDialog title="Inquiry guest messages" busy={!!busy} onClose={() => setMessagesOpen(false)}>
    {canOffer ? <button type="button" disabled={!!busy} onClick={() => void checkAvailability()}>
      {busy === 'checking' ? 'Checking availability…' : availability ? 'Refresh available times'
        : selection ? 'Choose replacement times' : 'Choose available times'}
    </button> : <p>Add the inquiry date and party size to offer alternate times.</p>}
    {canOffer && <button type="button" disabled={!!busy} onClick={() => void generate(true)}>
      Draft time unavailable · another date or waitlist
    </button>}
    {availability && <>
      <fieldset disabled={!!busy}>
        <legend>Add a time manually · Central</legend>
        <TimeInput12 aria-label="Time to offer" value={manualTime} onChange={event => {
          setManualTime(event.currentTarget.value)
          setError('')
          setNotice('')
        }}/>
        <button type="button" disabled={!manualTime || chosenMinutes.length >= maxInquiryOfferTimes}
          onClick={addManualTime}>Add time</button>
      </fieldset>
      {chosenMinutes.length > 0 && <div aria-label="Selected times to offer">
        <strong>Selected times</strong>
        <ul>{availability.arrivals.filter(option => chosenMinutes.includes(option.minute)).map(option =>
          <li key={option.minute}>{arrivalLabel(option)}{' '}
            <button type="button" disabled={!!busy} aria-label={'Remove ' + arrivalLabel(option)}
              onClick={() => {
                setChosenMinutes(current => current.filter(minute => minute !== option.minute))
                setNotice('')
              }}>Remove</button>
          </li>
        )}</ul>
      </div>}
      {availability.arrivals.length ? <fieldset disabled={!!busy}>
        <legend>Times to offer · {inquiry.date} · Central</legend>
        <p>Choose up to {maxInquiryOfferTimes} times. Selected times: {chosenMinutes.length}.</p>
        <div className="inquiry-offer-times">{availability.arrivals.map(option => {
          const checked = chosenMinutes.includes(option.minute)
          return <label key={option.minute}>
            <input type="checkbox" checked={checked} disabled={!checked && chosenMinutes.length >= maxInquiryOfferTimes}
              onChange={event => {
                const select = event.currentTarget.checked
                setChosenMinutes(current => select ? [...current, option.minute] : current.filter(minute => minute !== option.minute))
              }}/>
            <span>{arrivalLabel(option)}</span>
          </label>
        })}</div>
      </fieldset> : <p role="status">No available times found for {inquiry.date}. You can send a link for another date or the waitlist.</p>}
      {availability.arrivals.length>0&&<button type="button" disabled={!!busy || !chosenMinutes.length}
        onClick={() => void generate()}>
        {busy === 'generating' ? 'Generating link…' : 'Generate guest options link'}
      </button>}
    </>}
    {message && (noAlternateTimes || !selection) && <>
      {noAlternateTimes ? <p role="status">This invitation offers another date or the waitlist.</p> : <p>Offering {offeredTimes} Central on {inquiry.date}.</p>}
      <label>{availability ? 'Previously generated invitation' : 'Guest invitation'}<textarea readOnly rows={4} value={message} onFocus={event => event.target.select()} /></label>
      <div className="feed-actions">
        <button type="button" onClick={() => void Promise.resolve().then(() => navigator.clipboard.writeText(message))
          .then(() => setNotice('Message copied.')).catch(() => setNotice('Select the message text to copy it.'))}>Copy invitation</button>
        {sms && <a href={sms}>Open in Messages</a>}
        {inquiry.email && <a href={'mailto:' + encodeURIComponent(inquiry.email) + '?subject=' +
          encodeURIComponent(noAlternateTimes ? 'Your reservation inquiry at JusTini’s' : 'Alternate arrival times at JusTini’s') + '&body=' + encodeURIComponent(message)}>Open email draft</a>}
      </div>
      <p>Keep the inquiry open to receive the guest’s selection.</p>
    </>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    </TaskDialog>}
  </section>
}



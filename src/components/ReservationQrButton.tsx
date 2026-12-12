import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { inquiryStudio } from '../lib/inquiryConnection'
import { TaskDialog } from './TaskDialog'

export function ReservationQrButton() {
  const [open, setOpen] = useState(false)
  const [image, setImage] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!open || image) return
    let active = true
    setFailed(false)
    QRCode.toDataURL(inquiryStudio, { width: 720, margin: 4 })
      .then(url => { if (active) setImage(url) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [open, image])

  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      Reservation QR code
    </button>
    {open && <TaskDialog title="Reservation QR code" onClose={() => setOpen(false)}>
      <p>Scan to request a reservation.</p>
      {image ? (
        <img src={image} alt="Reservation request QR code"
          style={{ display: 'block', width: '100%', maxWidth: 360, margin: 'auto' }} />
      ) : failed ? (
        <p role="alert">Couldn’t load the QR code. Open the form below or reopen this window to retry.</p>
      ) : <p role="status">Loading QR code…</p>}
      <p><a href={inquiryStudio} target="_blank" rel="noopener noreferrer">Open reservation form</a></p>
    </TaskDialog>}
  </>
}

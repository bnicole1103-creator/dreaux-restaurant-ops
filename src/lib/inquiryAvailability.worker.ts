import {inquiryAvailability} from './inquiryAvailability'
import type {CapacityData} from './reservationCapacity'
import type {InquiryReservationSource} from '../components/InquiryReservationDialog'

self.onmessage = ({data}: MessageEvent<{day:CapacityData;inquiry:InquiryReservationSource}>) => {
  try {
    self.postMessage({availability:inquiryAvailability(data.day,data.inquiry)})
  } catch {
    self.postMessage({error:true})
  }
}

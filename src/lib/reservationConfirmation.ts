export type ConfirmationState={confirmation_open?:boolean;square_card_required?:boolean;square_card_saved?:boolean;link_id?:string|null;link_sent_at?:string|null;reminder_sent_at?:string|null;booking_confirmed?:boolean;confirmation_current?:boolean;valid?:boolean;responded_at?:string|null;expires_at?:string|null}
export function guestConfirmationLabel(state:ConfirmationState|null){
 return (state?.confirmation_current??(state?.booking_confirmed===true&&state.valid===true))?'Confirmed':'Not confirmed'
}
export function confirmationWorkflowLabel(state:ConfirmationState|null){
 if(guestConfirmationLabel(state)==='Confirmed')return 'Confirmed'
 if(state?.valid&&(state.link_sent_at||state.reminder_sent_at))return 'Confirmation sent · Awaiting guest'+(state.reminder_sent_at?' · Reminder sent':'')
 if(state?.link_id&&state.link_sent_at)return 'Confirmation link sent · Link expired'
 if(state?.confirmation_open===false)return 'Confirmation window closed'
 return 'Needs confirmation link sent'
}
export const confirmationOrigin='https://justinis-nola.vercel.app'
export function confirmationInvitation(link:string,opening=false,cardRequired=false){
 const invitation = `JusTini’s New Orleans: ${opening?'A spot opened up for your party! ':''}Please review and confirm your reservation here:\n${link}`
 return cardRequired ? invitation+'\n\nFor parties of 5 or more, your booking isn’t complete until you add a card on file and tap Confirm. There’s no charge at booking.' : invitation
}

export function reservationCardReminder(link:string){
 return `JusTini’s New Orleans: A quick reminder to add your card and tap Confirm. Your booking isn’t complete until both steps are done. There’s no charge at booking. Use this secure link:\n${link}`
}

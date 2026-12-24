# JusTini’s reservation agent · first rollout

**Location:** Guest Services → Inquiry inbox → Reservation agent and Agent follow-up queue.

The manager can run a read-only review, or start automatic booking. This release works while the signed-in manager's inbox remains open and visible. It is not a 24/7 server scheduler. The agent pauses for hidden pages and on navigation; an already in-flight operation may finish. It reviews up to eight eligible requests per pass using the existing one-minute inbox refresh and a minimum 45-second interval. Staff with inbox access can see persisted exceptions. The activity queue is a latest-outcome log, not an independent guest notification system.

The app checks New/Ready for review requests. Ordinary table seating for 1–15 guests can book the **first requested time** only when a verified physical table plan accommodates the full dining and reset window. Private events, unclear/invalid dates, explicit requests and packages, existing follow-up, possible duplicates, closed/blocked arrivals, unassigned overlapping bookings and uncertain availability go to staff. The automated flow never overrides capacity, moves another reservation, or automatically swaps indoor requests to the courtyard. It re-loads the source and uses the production fingerprint, transaction/lock and existing verified save. Agent-created reservation notes identify the automated origin. Guest confirmation and card acceptance are always separate.

## Deployment and setup

1. Apply `supabase/migrations/20261223233000_reservation_agent.sql` **before** deploying frontend. Its manager-only booking/record/claim RPCs use the existing reservation confirmation access guard. Staff read activity only for a location they can access through the inbox. Existing manual booking is unchanged.
2. Deploy the new `reservation-agent-send` Edge Function. Validate with a test booking before enabling automatic SMS. The function re-reads the guest form using the manager's session, checks the original versioned consent and destination, claims a one-time send, prevents replacement of an existing guest link, and uses existing SMS attempt and mark-sent RPCs. The existing card requirement is surfaced in the invitation; the agent does not collect or charge cards. On uncertain provider results, staff must review before retry.
3. Set the existing Twilio credentials and messaging service as server-only secrets: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_MESSAGING_SERVICE_SID`. Only set `RESERVATION_AGENT_SMS_ENABLED=true` after confirming registered messaging service, STOP/HELP processing, and an approved test send. By default SMS is off and bookings remain in the staff follow-up queue. Host inquiries or guest-form submissions without original explicit text opt-in go to staff for the link; an email fallback is not implemented. Do not infer consent from a supplied telephone number or email address.
4. Deploy UI and start from Review inquiries. Verify a test table booking, collision, private party, previously linked request, no-consent request and card-required invitation. Turn off Auto-booking via Pause agent. To disable automatic SMS independently, remove the enable secret or set it false.

## Tested before opening PR

- Isolated application policy tests with actual capacity planner.
- Isolated PGlite transaction/permissions tests with mocked upstream capacity RPC and existing inquiry-to-booking link; production RPC not called.
- TypeScript + Vite production build with baseline source matched to current main.
- Edge Function syntax bundling (no live provider calls). No production reservation or message modified in development.

A future unattended version needs a narrowly scoped server-side booking identity, a fresh authenticated guest-form feed and durable scheduler/leases. Do not reuse or persist a manager browser token for background jobs.

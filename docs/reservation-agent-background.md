# Reservation agent background mode

The manager inbox enables or pauses a server-side worker that checks new host and guest inquiries every minute, including overnight. The default is paused. On initial enable or re-enable, the cursor starts at that moment; old requests remain for staff. Availability and capacity are revalidated under locks, with a short-lived lease and a stable inquiry link; exceptions are recorded in the existing activity queue. The manager who authorized operation must still have active manager permissions. No browser session, manager JWT, or card details are stored by the worker.

The worker saves only eligible arrivals, in pending status, and directs staff to send confirmation/card links using the existing app flow. It does not auto-send SMS, handle payments, approve private events or change existing assignments. A changed or unavailable inquiry is deferred to staff. No actual reservations are created in smoke tests.

Deploy the first migration, deploy edge function `reservation-agent-background` (its existing dispatch-token authentication must be preserved; gateway JWT verification is disabled), and then apply the schedule migration. The worker requires the existing server-only dispatch and inquiry-sync tokens and guest studio read-only agent feed. Verify the paused heartbeat and feed status before activating. Pause from the manager inbox to revoke the lease. To stop the scheduler entirely, unschedule the named cron job. Do not remove active reservations during rollback.

Run `node tests/reservation-background-db.test.mjs` using PGlite to verify the manager controls, service authorization, lease, duplicate and overlap safeguards. The fixture substitutes capacity and guest capture, so it is not a live booking integration test.

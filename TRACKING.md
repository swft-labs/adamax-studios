# Meta Pixel + Conversions API

Pixel `1842327630137173`. Primary conversion: **Schedule** (a booked sales call on the
"Adamax Viral Clinic Growth Audit" GoHighLevel calendar, ID `XDfbRsdGvqIMZ6dmHaIG`).

## How it works

| Event | Browser (Pixel) | Server (Conversions API) | Shared event ID |
|---|---|---|---|
| PageView | every page load, `assets/js/adx.js` | `POST /api/ev/page` (beacon from the same page) | `pv.<random>` per load |
| Schedule | when the calendar reports a completed booking | sent once the **GHL appointment webhook** verifies the booking (`POST /api/ghl/appointment`) | `schedule_<GHL appointment ID>` |
| Lead | not used: the site has no application form apart from the booking calendar, so a Lead would duplicate every Schedule | | |

**Booking detection.** When the booking is submitted, the GHL iframe posts
`["set-sticky-contacts", "_ud", <contact + appointment JSON>]` to the page, then
`["msgsndr-booking-complete", {calendarId}]`, then redirects to `/pre-call-info`.
Opening the calendar, picking a time or abandoning posts neither message. On
`msgsndr-booking-complete` the page:

1. sends the booking context to `POST /api/ev/booking` as a beacon, which survives the redirect: appointment ID, fbp, fbc, external ID, the standard contact fields (hashed on arrival; no form answers) and attribution;
2. fires `fbq('track', 'Schedule', {}, {eventID: 'schedule_<id>'})`.

`/api/ev/booking` only stores that context. Nothing goes to Meta until the GHL
webhook (authenticated with a shared secret) confirms the appointment. Whichever
of the two arrives second triggers the send. If the browser context never arrives
(script blocked), the webhook waits 8 seconds, then sends with the contact data GHL provides.

**Duplicates.** `sched:sent:<appointmentId>` in Redis is the persistent
idempotency record, kept 400 days. Duplicate webhooks, reschedules (same
appointment ID), status changes, confirmation-page refreshes and replayed beacons
all find it and send nothing. A short lock stops two simultaneous invocations both
sending. PageView beacons are idempotent per event ID (48 h).

**Match quality.** Sent to Meta where available: `_fbp`, `_fbc`, client IP and user agent
(from the browser request), `external_id` (a first-party visitor ID, identical in the
Pixel and the API, plus the GHL contact ID), and SHA-256 of normalised email, phone,
first/last name, city, state, ZIP and country. `_fbc` is built from a real `fbclid`
(`fb.1.<ms>.<fbclid>`) and never invented.

**Attribution.** UTM source/medium/campaign/content/term, fbclid, landing page and
external referrer are kept first-party (first and last touch, in localStorage) and
stored with the appointment under `attr:<appointmentId>`. None of it goes to Meta.

**Consent.** Browsers sending Global Privacy Control, or pages that set
`window.ADX_TRACKING_CONSENT = false` before the script, get no Pixel, no cookies and
no server events. A booking from such a browser is recorded as opted out and never
sent. The privacy policy already discloses the Meta Pixel.

**Existing integrations checked.** Neither GHL calendar has its own Facebook Pixel
set (checked on 2027-01-01; both `pixel_id` fields are empty), and no page loaded a
Pixel before this change.

## Files

- `assets/js/adx.js`: Pixel base code, PageView, booking detection and attribution. Loaded once from every page's `<head>`. Only `index.html` lists the Schedule calendar (`data-schedule-calendars`).
- `api/ev/page.js`, `api/ev/booking.js`: browser endpoints. They accept requests from our own site only.
- `api/ghl/appointment.js`: the GHL webhook.
- `api/_lib/`: config, Redis, hashing + Graph API client (3 attempts with backoff on network errors, 5xx, 429 and Meta's temporary error codes), Schedule logic. Not served.
- `tests/tracking/`: local end-to-end suite (`sh tests/tracking/run.sh`).

## Environment variables (Vercel → adamax-viral-audit → Settings → Environment Variables)

| Name | Required | Value |
|---|---|---|
| `META_CAPI_ACCESS_TOKEN` | yes | Events Manager → pixel → Settings → Conversions API → Generate access token. Server only. |
| `GHL_WEBHOOK_SECRET` | yes | Any long random string, e.g. `openssl rand -hex 32`. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | yes | Created automatically when you connect Upstash Redis (below). `UPSTASH_REDIS_REST_URL` / `_TOKEN` also work. |
| `META_TEST_EVENT_CODE` | testing only | The `TEST…` code from Events Manager → Test events. Remove after testing. |
| `META_GRAPH_API_VERSION` | no | Default `v27.0`. |
| `META_SCHEDULE_CALENDAR_IDS` | no | Default `XDfbRsdGvqIMZ6dmHaIG`. Comma-separated. The follow-up calendar (`qybQcay1gUkbe4eP8jBX`) is deliberately not counted. |
| `SITE_URL` | no | Default `https://viral.adamaxstudios.com`. |
| `SCHEDULE_CONTEXT_WAIT_MS` | no | Default `8000`. |

Until the required variables exist, the endpoints return 503 and nothing is sent
server-side. The browser Pixel works regardless.

## Setup

1. **Redis.** Vercel → project adamax-viral-audit → Storage → Create → Upstash (Redis), free plan → connect it to the project (Production and Preview).
2. **Meta token.** Events Manager → pixel 1842327630137173 → Settings → Conversions API → *Generate access token*. Add it as `META_CAPI_ACCESS_TOKEN`.
3. **Webhook secret.** Add `GHL_WEBHOOK_SECRET`.
4. **Redeploy** production: Vercel → Deployments → latest production → Redeploy. Env var changes only apply to new deployments.
5. **GHL workflow.** Automation → Workflows → new workflow:
   - Trigger: **Customer Booked Appointment**, filter *Calendar is* "Adamax Viral Clinic Growth Audit".
   - Action: **Webhook** (or **Custom Webhook**), method POST, URL
     `https://viral.adamaxstudios.com/api/ghl/appointment?key=<GHL_WEBHOOK_SECRET>`.
     With Custom Webhook you can instead leave `?key=` off and send the header
     `Authorization: Bearer <GHL_WEBHOOK_SECRET>`. That keeps the secret out of URLs and logs.
   - Publish.
6. **No double counting.** Don't add any other source of Schedule for this pixel: no GHL "Facebook Conversion API" workflow action, no Pixel ID in the calendar settings, no Zapier/Make Meta actions.
7. Recommended: verify `adamaxstudios.com` in Business Manager → Brand safety → Domains.

## Testing in Meta Events Manager

1. Events Manager → pixel → **Test events**. Copy the test code, set it as `META_TEST_EVENT_CODE`, redeploy.
2. In Test events, under *Test browser events*, open `https://viral.adamaxstudios.com`.
   Expected: **PageView** from *Browser* and *Server*, shown as deduplicated.
3. Book a real test appointment on the calendar with your own email.
   Expected: **Schedule** from *Browser* and *Server*, same event ID `schedule_<id>`, deduplicated.
4. Vercel → project → Logs: expect a `ghl_webhook` line with a non-null `appointmentId`,
   then `capi_schedule_sent` with `"withBrowserContext":true`.
5. Refresh `/pre-call-info` and re-run the workflow for that contact: no new Schedule (log status `duplicate`).
6. Open the site in a fresh browser, open the calendar, pick a time, leave: no Schedule.
7. With an ad blocker on, book again: Schedule still arrives from *Server*.
8. Cancel the test appointments in GHL. Remove `META_TEST_EVENT_CODE` and redeploy.

If the `ghl_webhook` log shows `appointmentId: null`, the webhook returns 422. Add
Custom Data `appointment_id` = the appointment ID merge field in the webhook action,
and `booked_at` = the booking's created time if `event_time` looks wrong.

## Local end-to-end suite

`sh tests/tracking/run.sh` (needs Google Chrome; installs Playwright locally). It
runs the real page against a mock Redis, a mock Graph API and an HTTPS stand-in for
the GHL calendar and facebook.com, in visible Chrome windows because the Pixel
ignores headless browsers. It covers PageView and Schedule dedup, event time, hashing,
abandoned bookings, refreshes, duplicate webhooks, blocked Pixel, no JavaScript,
webhook-before-browser races, GPC, retries/failures and token exposure.
